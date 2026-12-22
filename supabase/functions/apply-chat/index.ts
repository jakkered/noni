// Applying to Noni, as a conversation (web /apply).
//
// Anyone can sign in with Google now; what they get is an application, not
// access. A company answers the basics a UGC agency asks on a first call. A
// creator answers the basics (age, gender, country, experience); languages,
// interests, socials and videos are asked on their profile, never here too.
// The creator questions branch on experience: someone who has
// done paid UGC is asked about their campaigns, someone brand new is told
// what UGC is and asked what they are comfortable filming instead.
//
// Same wire format as onboarding-chat, so the web reuses its chat UI. The
// agenda is fixed here; the model (Haiku) only writes the words. When the
// last question is answered the application goes to review and the founders
// get an email (a row in leads). The platform admin decides in /ops.
//
// POST { action: 'state', kind? }
//   200 { applications: [{ id, kind, status, decision_note }], has_profile,
//         messages?, pending?, first_name?, progress? }   (chat fields with kind)
// POST { action: 'start', kind }      creates the draft if there is none
// POST { action: 'turn', kind, answer?: { slot, value, text }, in_app?: true }   in_app: the Noni app's Get Started chat
//   200 text/event-stream: { type: 'delta', text } | { type: 'done', pending, progress, status }
// POST { action: 'first_scan' }       an approved company's first visit: read their site once
// POST { action: 'list' }                                  platform admin
// POST { action: 'decide', id, decision: 'approve'|'reject', note? }   platform admin
//
// Signed-in users only. An applicant has no profile, so this checks the
// token itself instead of wp8.authenticate.

import Anthropic from 'npm:@anthropic-ai/sdk@1.10.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { type EmailContent, greet, sendEmail } from '../_shared/email.ts';
import { logAiRun, tokensOf } from '../_shared/ai/spend.ts';
import { adminClient, corsHeaders, handleCors, jsonResponse } from '../_shared/wp8.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const MODEL = Deno.env.get('NONI_ONBOARDING_CHAT_MODEL') ?? 'claude-haiku-5-5';
const WEB_URL = 'https://www.usenoni.app';

type Kind = 'company' | 'creator';
type Option = { value: string; label: string };
type SlotKind = 'choice' | 'multi' | 'text' | 'age' | 'done' | 'closed';

type Slot = {
  key: string;
  kind: SlotKind;
  ask: string;
  options?: Option[];
  placeholder?: string;
  followUp?: boolean;
  /** Most picks for a multi. */
  max?: number;
  when?: (a: Answers) => boolean;
  /** Fixed words for this question, said as written instead of the model's. */
  say?: string;
};

type Answers = Record<string, string | string[]>;

export type SlotSpec = { key: string; kind: SlotKind; options?: Option[]; placeholder?: string; draft?: string; max?: number };

// ---------------------------------------------------------------- agendas

const COMPANY: Slot[] = [
  {
    key: 'company_name',
    kind: 'text',
    ask: "First message. Say hi with their first name, say you are Noni, and say you have a few quick questions before you get started (use those words). Ask the name of their company. Under 30 words.",
    placeholder: 'Company name',
  },
  {
    key: 'website',
    kind: 'text',
    ask: 'Ask for their website.',
    placeholder: 'yourcompany.com',
  },
  {
    key: 'goal',
    kind: 'choice',
    ask: 'Ask what the videos should do first for them.',
    options: [
      { value: 'signups', label: 'Downloads and accounts' },
      { value: 'audience', label: 'A bigger audience' },
      { value: 'trust', label: 'Trust in the brand' },
    ],
  },
  {
    key: 'platforms',
    kind: 'multi',
    ask: 'Ask where the videos should go. They can pick more than one.',
    options: [
      { value: 'tiktok', label: 'TikTok' },
      { value: 'instagram', label: 'Instagram Reels' },
      { value: 'youtube', label: 'YouTube Shorts' },
    ],
  },
  {
    key: 'creators_wanted',
    kind: 'choice',
    ask: 'Ask how many creators they want posting. Mention creators on Noni apply to brands, so they pick who they like.',
    options: [
      { value: '1-5', label: '1 to 5' },
      { value: '5-10', label: '5 to 10' },
      { value: '10-25', label: '10 to 25' },
      { value: '25+', label: '25 or more' },
    ],
  },
  {
    key: 'launch',
    kind: 'choice',
    ask: 'Ask when they want the first videos live.',
    options: [
      { value: 'this_week', label: 'This week' },
      { value: 'this_month', label: 'Within a month' },
      { value: 'exploring', label: 'Just exploring' },
    ],
  },
  {
    key: 'done',
    kind: 'done',
    ask: 'Close in one short sentence: that is everything, and there is one last choice on the next screen. No question.',
  },
];

/** What Noni says to a creator outside the United States; the chat ends on it. */
const UNAVAILABLE = 'Sorry, Noni only works with creators in the United States right now.';

/** What Noni tells someone brand new to UGC. The owner's words. */
const UGC_BASICS =
  'No problem! Everyone starts somewhere. UGC stands for user-generated content: any text, photo, video, or review made by everyday people or customers rather than by a brand itself. It feels like a real recommendation from a peer instead of a polished ad. Make sense?';

/** The phone question, word for word. The app shows a number pad and writes it as (555) 123-4567. */
const PHONE_ASK = "What's your phone number?";
/** The ten digits of a US number, or null. A leading 1 (autofill adds it) is dropped. */
function phoneDigits(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d.length === 10 ? d : null;
}
const phoneText = (d: string) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;

/** The last question, word for word. */
const FOUND_VIA = 'Last one. How did you hear about Noni?';
/** A guest's last line in the app: Google saves the answers and makes the account. */
const SIGN_IN = 'Now sign in with Google to save your progress.';
/** The last line for someone signed in, in the app. The app opens on it, so it is only read by an older build. */
const YOU_ARE_IN = "You're in.";

const experienced = (a: Answers) => a.experience === 'pro' || a.experience === 'some';
const brandNew = (a: Answers) => a.experience === 'new';

const CREATOR: Slot[] = [
  {
    key: 'age',
    kind: 'age',
    ask: "Say that brands on Noni pay creators to make short videos, and a few quick questions build their creator profile (only if nothing has been said yet in this chat, open with hi, their first name and that you are Noni). Ask how old they are, and say some campaigns are 18+. Under 35 words.",
  },
  {
    key: 'gender',
    kind: 'choice',
    ask: 'Ask their gender, and say brands sometimes look for a certain creator.',
    options: [
      { value: 'female', label: 'Female' },
      { value: 'male', label: 'Male' },
    ],
  },
  {
    key: 'country',
    kind: 'choice',
    ask: 'Ask which country they live in. One short question. Do not ask for a city.',
    options: [
      { value: 'US', label: 'United States' },
      { value: 'other', label: 'Other' },
    ],
  },
  // Noni only pays creators in the United States. Anywhere else, the chat
  // ends here: this slot is never answered, so nothing after it is asked.
  {
    key: 'unavailable',
    kind: 'closed',
    when: (a) => Boolean(a.country) && a.country !== 'US',
    ask: `Say exactly: ${UNAVAILABLE}`,
  },
  // Languages are not asked here: the creator picks them on their profile, the first step of setup.
  {
    key: 'experience',
    kind: 'choice',
    ask: 'Ask if they have done UGC before.',
    options: [
      { value: 'pro', label: "Yes, I've done paid UGC" },
      { value: 'some', label: 'A little' },
      { value: 'new', label: "No, I'm brand new" },
    ],
  },
  {
    key: 'ugc_basics',
    kind: 'choice',
    when: brandNew,
    ask: 'They are brand new. Explain what UGC is, then ask if that makes sense.',
    say: UGC_BASICS,
    options: [{ value: 'got_it', label: "Got it, I'm in" }],
    placeholder: 'Or ask me anything about it',
  },
  // Socials and interests are not asked here either: the profile asks them, once.
  {
    key: 'campaigns_done',
    kind: 'choice',
    when: experienced,
    ask: 'Ask how many UGC campaigns they have done.',
    options: [
      { value: '1-5', label: '1 to 5' },
      { value: '5-20', label: '5 to 20' },
      { value: '20+', label: 'More than 20' },
    ],
  },
  // The proudest campaign and video links are not asked here: creators add
  // them on their profile afterwards.
  {
    key: 'phone',
    kind: 'text',
    ask: 'Ask for their phone number.',
    // Fixed words: nothing to react to, and no wait on a model.
    say: PHONE_ASK,
    placeholder: '(555) 555-5555',
  },
  {
    key: 'found_via',
    kind: 'choice',
    ask: 'Last one. Ask how they found Noni.',
    // Fixed words: the last question is never left to a model call that can fail.
    say: FOUND_VIA,
    options: [
      { value: 'tiktok', label: 'TikTok' },
      { value: 'instagram', label: 'Instagram' },
      { value: 'youtube', label: 'YouTube' },
      { value: 'x', label: 'X' },
      { value: 'facebook', label: 'Facebook' },
      { value: 'snapchat', label: 'Snapchat' },
      { value: 'linkedin', label: 'LinkedIn' },
      { value: 'google', label: 'Google' },
      { value: 'chatgpt', label: 'ChatGPT' },
      { value: 'claude', label: 'Claude' },
      { value: 'podcast', label: 'Podcast' },
      { value: 'newsletter', label: 'Blog or newsletter' },
      { value: 'friend', label: 'A friend' },
      { value: 'invite_code', label: 'Invite code' },
    ],
  },
  {
    key: 'done',
    kind: 'done',
    ask: 'Close in two short sentences: their profile is done and they are in. Next they get the Noni app to browse brands and apply to campaigns.',
  },
];

const AGENDAS: Record<Kind, Slot[]> = { company: COMPANY, creator: CREATOR };

// ---------------------------------------------------------------- state

type ChatMessage = { role: 'assistant' | 'user'; text: string; slot: string };
type ChatState = { messages: ChatMessage[]; answered: string[]; followups: Record<string, number> };

type App = {
  id: string;
  kind: Kind;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  full_name: string | null;
  email: string | null;
  chat: Partial<ChatState>;
  answers: Answers;
  decision_note: string | null;
};

type State = { app: App; chat: ChatState; firstName: string; userId: string };

function stateOf(app: App, userId: string): State {
  const raw = app.chat ?? {};
  return {
    app,
    userId,
    firstName: String(app.full_name ?? '').trim().split(/\s+/)[0] ?? '',
    chat: { messages: raw.messages ?? [], answered: raw.answered ?? [], followups: raw.followups ?? {} },
  };
}

function nextSlot(s: State): Slot | null {
  return (
    AGENDAS[s.app.kind].find((slot) => !s.chat.answered.includes(slot.key) && (slot.when ? slot.when(s.app.answers) : true)) ??
    null
  );
}

/** Answered out of everything that applies to them so far. */
function progressOf(s: State): { at: number; total: number } {
  const asked = AGENDAS[s.app.kind].filter((x) => x.kind !== 'done' && x.kind !== 'closed' && (x.when ? x.when(s.app.answers) : true));
  return { at: asked.filter((x) => s.chat.answered.includes(x.key)).length, total: asked.length };
}

function specFor(slot: Slot | null): SlotSpec | null {
  if (!slot) return null;
  return {
    key: slot.key,
    kind: slot.kind,
    ...(slot.options ? { options: slot.options } : {}),
    ...(slot.placeholder ? { placeholder: slot.placeholder } : {}),
    ...(slot.max ? { max: slot.max } : {}),
  };
}

function wwwHost(url: string): string {
  const host = url.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!host) return '';
  return host.startsWith('www.') ? host : `www.${host}`;
}

function handle(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  // A pasted profile link becomes the handle.
  const fromUrl = t.match(/(?:instagram\.com|tiktok\.com)\/@?([A-Za-z0-9._]+)/i)?.[1];
  const h = (fromUrl ?? t.split(/\s+/)[0]).replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '');
  return h ? `@${h}` : null;
}

function links(raw: string): { url: string }[] {
  const found = raw.match(/(https?:\/\/[^\s,]+|(?:www\.)?(?:tiktok|instagram|youtube|youtu|drive\.google|vimeo)\.[a-z]+\/[^\s,]+)/gi) ?? [];
  return [...new Set(found.map((u) => (u.startsWith('http') ? u : `https://${u}`)))].slice(0, 12).map((url) => ({ url }));
}

// ---------------------------------------------------------------- saving

async function saveAnswer(admin: SupabaseClient, s: State, slot: Slot, value: string | string[], text: string): Promise<void> {
  const one = Array.isArray(value) ? value[0] ?? '' : value;
  let stored: string | string[] = one;
  // A written answer, or words typed instead of tapping a choice.
  if (slot.kind === 'text' || (slot.kind === 'choice' && !slot.options?.some((o) => o.value === one))) stored = (text || one).trim();
  if (slot.kind === 'multi') stored = Array.isArray(value) ? value : [value];
  if (slot.key === 'website') stored = wwwHost(text || one);
  if (slot.key === 'company_name') stored = (text || one).trim().slice(0, 80);
  if (slot.key === 'phone') stored = phoneDigits(text || one) ?? '';
  s.app.answers = { ...s.app.answers, [slot.key]: stored };

  // A guest has no account yet: the profile is written when they claim it.
  if (s.app.kind !== 'creator' || !s.userId) return;
  await saveProfile(admin, s.userId, profilePatch(slot.key, stored));
}

/** What one creator answer writes on their profile. */
function profilePatch(key: string, stored: string | string[]): Record<string, unknown> {
  const one = Array.isArray(stored) ? stored[0] ?? '' : stored;
  const slot = { key };
  const patch: Record<string, unknown> = {};
  const typed = typeof stored === 'string' ? stored : '';
  switch (slot.key) {
    case 'age': {
      const age = Math.round(Number(one));
      if (Number.isFinite(age) && age >= 18 && age <= 100) patch.birth_year = new Date().getUTCFullYear() - age;
      break;
    }
    case 'gender':
      if (['female', 'male', 'nonbinary', 'undisclosed'].includes(one)) patch.gender = one;
      break;
    case 'country':
      patch.country = typed.slice(0, 60);
      break;
    case 'found_via':
      patch.found_via = typed.slice(0, 60);
      break;
    case 'experience':
      if (['pro', 'some', 'new'].includes(one)) patch.experience = one;
      break;
    case 'instagram':
    case 'tiktok':
      patch[slot.key] = one === 'none' ? null : handle(typed);
      break;
    case 'campaigns_done':
      patch.campaigns_done = typed;
      break;
    case 'best_campaign':
      patch.best_campaign = typed;
      break;
    case 'portfolio':
    case 'starter_videos':
      patch.portfolio = one === 'none' ? [] : links(typed);
      break;
    case 'niches':
      patch.niches = Array.isArray(stored) ? stored.slice(0, 5) : stored;
      break;
    case 'languages':
      patch.languages = (Array.isArray(stored) ? stored : [stored]).map((l) => String(l).toLowerCase().trim()).filter(Boolean).slice(0, 5);
      break;
  }
  return patch;
}

async function saveProfile(admin: SupabaseClient, userId: string, patch: Record<string, unknown>): Promise<void> {
  if (!Object.keys(patch).length) return;
  const { error } = await admin
    .from('creator_profiles')
    .upsert({ user_id: userId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw error;
}

async function saveApp(admin: SupabaseClient, s: State, extra: Record<string, unknown> = {}): Promise<void> {
  const chat = { ...s.chat, messages: s.chat.messages.slice(-80) };
  const { error } = await admin
    .from('applications')
    .update({ chat, answers: s.app.answers, updated_at: new Date().toISOString(), ...extra })
    .eq('id', s.app.id);
  if (error) throw error;
}

/** Finished. A creator goes into review; a company is let straight in (its
    workspace is made now) and picks next whether it runs the campaigns
    itself or Noni does it for them. The founders hear about both through
    leads (notify-lead). */
async function submit(admin: SupabaseClient, s: State): Promise<void> {
  s.app.status = 'pending';
  await saveApp(admin, s, { status: 'pending', submitted_at: new Date().toISOString() });
  /* Creators are in as soon as the profile is done: there is no call and
     no review. Brands decide who they work with when creators apply to
     their campaigns. */
  {
    const { error } = await admin.rpc('approve_application', { p_id: s.app.id, p_note: 'Signed up on the website' });
    if (error) console.error('apply-chat auto approve', error.message);
    else s.app.status = 'approved';
  }
  const a = s.app.answers;
  const phone = phoneDigits(String(a.phone ?? ''));
  // The account exists now (approve made it): the number goes on it, as the app stores phones.
  if (phone && s.userId && s.app.status === 'approved') {
    const { error } = await admin.from('profiles').update({ phone: `+1${phone}` }).eq('id', s.userId);
    if (error) console.error('apply-chat phone', error.message);
  }
  const lines = Object.entries(a).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
  await admin.from('leads').insert({
    kind: s.app.kind === 'company' ? 'business' : 'creator',
    name: s.app.full_name ?? s.app.email ?? 'Applicant',
    email: s.app.email,
    phone: phone ? phoneText(phone) : null,
    company: s.app.kind === 'company' ? String(a.company_name ?? '') || null : null,
    website: s.app.kind === 'company' ? String(a.website ?? '') || null : null,
    message: s.app.kind === 'company'
      ? `Signed up on the website. Next they pick do it yourself or done for you.\n\n${lines.join('\n')}`
      : `Signed up as a creator.\n\n${lines.join('\n')}`,
    source: 'apply',
  });
}

// ---------------------------------------------------------------- the model

const SYSTEM = `You are Noni, a UGC platform where brands pay creators to make short videos, talking to someone applying in a chat. You are warm, sharp and quick. Each turn the app tells you what to ask next; your job is the words.

How you write:
- Short. Under 25 words per message unless the instruction says to explain something. At most one quick line reacting to what they said, then the question.
- It should feel like momentum, never like a form.
- A reaction must be specific to what they said, never generic praise ("Great!", "Love it", "Awesome"). Do not repeat their answer back to them.
- Plain words. No em dashes or en dashes, no emoji, no exclamation marks, no hype words, no filler ("seamless", "empower", "unlock", "game-changer", "dive in", "elevate").
- Never invent facts about them.
- If they asked a question instead of answering, answer it in a sentence or two, then ask again.
- The answer choices are shown to them as buttons under your message. NEVER list, name or paraphrase choices in your message; just ask the question.
- Address them as "you". Use their first name only in your first message.
- Do not include internal or system XML tags in your response.`;

const FOLLOW_UP_TOOL = {
  name: 'follow_up',
  description:
    'Call this after your message when, instead of moving on, your message asked one follow-up about their last written answer because it was too thin to understand. Do not call it when you moved on to the next question.',
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      reason: { type: 'string', description: 'What was missing, in a few words.' },
      question: {
        type: 'string',
        description: 'The one follow-up question your message asks them, word for word, ending with a question mark.',
      },
    },
    required: ['reason', 'question'],
  },
};

function turnInstruction(s: State, slot: Slot | null, last: { slot: Slot; text: string; mayFollowUp: boolean } | null): string {
  const who = s.app.kind === 'company' ? 'a company applying to find creators' : 'a creator applying to work with brands';
  const parts = [`They are ${who}. Name: ${s.firstName || 'unknown'}.`];
  const a = s.app.answers;
  if (s.app.kind === 'company' && a.company_name) parts.push(`Company: ${a.company_name}${a.website ? ` (${a.website})` : ''}`);
  if (last) {
    parts.push(`They just answered "${last.slot.key}": ${last.text}`);
    if (last.mayFollowUp) {
      parts.push('If that answer is too thin to understand, ask ONE short follow-up about it instead of moving on, and call the follow_up tool. Otherwise move on.');
    }
  }
  if (slot) parts.push(`Next: ${slot.ask}`);
  return parts.join('\n\n');
}

function fallbackLine(slot: Slot, s: State): string {
  const hi = `Hi${s.firstName ? ` ${s.firstName}` : ''}, I'm Noni.`;
  const lines: Record<string, string> = {
    company_name: `${hi} A few quick questions and you're set up with creators. What's your company called?`,
    website: "What's your website?",
    goal: 'What should the videos do first?',
    platforms: 'Where should the videos go?',
    creators_wanted: 'How many creators do you want posting?',
    monthly_budget: "What's your monthly UGC budget?",
    launch: 'When do you want the first videos live?',
    runs_campaigns: 'Who will run the campaigns day to day?',
    age: `${hi} How old are you? Some campaigns are 18+.`,
    gender: "What's your gender? Brands sometimes look for a certain creator.",
    country: 'Which country do you live in?',
    experience: 'Have you done UGC before?',
    found_via: FOUND_VIA,
    ugc_basics: UGC_BASICS,
    instagram: "What's your main Instagram?",
    tiktok: "What's your main TikTok?",
    campaigns_done: 'How many UGC campaigns have you done?',
    best_campaign: "What's the campaign you're proudest of?",
    portfolio: 'Paste links to your best videos. Brands see them when you apply.',
    starter_videos: 'Any videos you are proud of? Paste links, or skip.',
    niches: 'What content are you interested in?',
    languages: 'What languages do you speak?',
    done: s.app.kind === 'creator' ? "That's it. You're in." : "That's it. You're set up.",
  };
  // Never a line with no question in it: the slot's own instruction is the last resort.
  return lines[slot.key] ?? slot.say ?? "That's it. You're in.";
}

function sse(obj: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}

// ---------------------------------------------------------------- decisions

async function sendDecisionEmail(app: App, approved: boolean, note: string | null): Promise<void> {
  if (!Deno.env.get('RESEND_API_KEY') || !app.email) return;
  const name = typeof app.full_name === 'string' ? app.full_name : null;
  const company = app.kind === 'company';
  const subject = approved
    ? company
      ? "You're in. Your Noni workspace is open"
      : "You're in. Welcome to Noni"
    : 'About your Noni application';
  const content: EmailContent = approved
    ? company
      ? {
          preview: 'Sign in with Google to set up your first campaign.',
          heading: "You're in. Your workspace is open",
          paragraphs: [
            greet(name, "we read your application and we'd love to work with you. Your Noni workspace is open and ready to set up."),
          ],
          cta: { label: 'Open your workspace', url: `${WEB_URL}/apply` },
          steps: [
            `Sign in with Google as ${app.email}.`,
            'Answer a few quick questions while Noni reads your website.',
            'Pick a plan and your creators can start posting.',
          ],
        }
      : {
          preview: 'Sign in and start applying to brands.',
          heading: "You're in. Welcome to Noni",
          paragraphs: [
            greet(name, "you're approved as a Noni creator. Brands post what they need, you apply to the ones you like, and you get paid for every post that goes live."),
          ],
          cta: { label: 'Sign in to Noni', url: `${WEB_URL}/apply` },
          steps: [
            `Sign in with Google as ${app.email}.`,
            'Get the Noni app on your iPhone.',
            'Apply to brands in the Market tab.',
          ],
        }
    : {
        preview: 'An update on your application.',
        heading: 'About your Noni application',
        paragraphs: [
          greet(name, "thanks for applying to Noni. We can't take you on right now."),
          ...(note ? [note] : []),
          "You're welcome to apply again later.",
        ],
      };
  try {
    await sendEmail({ to: app.email, subject, content });
  } catch (e) {
    console.error('apply-chat email', e instanceof Error ? e.message : e);
  }
}

// ---------------------------------------------------------------- handler

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Stands in for the user while a guest chats: no id, no email. */
const GUEST = { id: '', email: undefined as string | undefined, user_metadata: {} as Record<string, unknown> };
/** True only for a service role key of this project: the website's server,
    never a browser. The key here and the website's can differ in form
    (sb_secret_ or JWT), so it is proven by an admin-only call. */
async function isServiceKey(token: string): Promise<boolean> {
  if (!token) return false;
  if (token === Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) return true;
  try {
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/auth/v1/admin/users?page=1&per_page=1`, {
      headers: { Authorization: `Bearer ${token}`, apikey: token },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** A guest can ask questions back for a while, not forever. */
const GUEST_TURNS = 60;

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  const admin = adminClient();
  const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
  // The website relays a signed-out creator with the service key and the
  // guest id from their cookie: the chat runs before there is an account.
  const guestHeader = req.headers.get('x-noni-guest') ?? '';
  const relayed = UUID.test(guestHeader) && (await isServiceKey(token));
  const { data: auth } = relayed ? { data: null } : await admin.auth.getUser(token);
  // The Noni app's Get Started chat also runs before there is an account:
  // nobody is signed in on the token, and the guest id comes from the device.
  // Signing in is the last step there, and claim moves the answers over.
  const guestId = UUID.test(guestHeader) && (relayed || !auth?.user) ? guestHeader.toLowerCase() : null;
  const user = guestId ? GUEST : auth?.user;
  if (!user) return jsonResponse({ error: 'unauthorized' }, 401);

  const body = ((await req.json().catch(() => null)) ?? {}) as {
    action?: string;
    kind?: string;
    id?: string;
    decision?: string;
    note?: string;
    answer?: { slot?: string; value?: string | string[]; text?: string };
    /** What they said on the website before signing in. */
    name?: string;
    intro?: unknown;
    /** claim: the guest id their answers were saved under. */
    guest?: string;
    /** turn: the chat is running inside the Noni app, not on the website. */
    in_app?: boolean;
    /** The app goes straight in when a signed-in creator finishes: send no closing line. */
    no_ending?: boolean;
  };
  const kind: Kind | null = body.kind === 'company' || body.kind === 'creator' ? body.kind : null;

  if (guestId && (kind !== 'creator' || !['state', 'start', 'turn'].includes(String(body.action)))) {
    return jsonResponse({ error: 'Sign in first' }, 401);
  }
  const { data: profile } = guestId
    ? { data: null }
    : await admin.from('profiles').select('id, role').eq('id', user.id).maybeSingle();
  const platformAdmin = profile?.role === 'admin';

  // ------------------------------------------------ admin: list and decide
  if (body.action === 'list' || body.action === 'decide') {
    if (!platformAdmin) return jsonResponse({ error: 'forbidden' }, 403);
    if (body.action === 'list') {
      const { data, error } = await admin
        .from('applications')
        .select('id, kind, status, email, full_name, answers, submitted_at, decided_at, decision_note, company_id, user_id')
        .neq('status', 'draft')
        .order('submitted_at', { ascending: false })
        .limit(200);
      if (error) return jsonResponse({ error: error.message }, 500);
      const creatorIds = (data ?? []).filter((a) => a.kind === 'creator').map((a) => a.user_id);
      const { data: resumes } = creatorIds.length
        ? await admin.from('creator_profiles').select('*').in('user_id', creatorIds)
        : { data: [] };
      const byUser = new Map((resumes ?? []).map((r) => [r.user_id, r]));
      return jsonResponse({ applications: (data ?? []).map((a) => ({ ...a, resume: byUser.get(a.user_id) ?? null })) });
    }
    if (!body.id || (body.decision !== 'approve' && body.decision !== 'reject')) {
      return jsonResponse({ error: 'expected { id, decision }' }, 400);
    }
    const note = body.note?.trim() || null;
    const { data: decided, error } = await admin.rpc(body.decision === 'approve' ? 'approve_application' : 'reject_application', {
      p_id: body.id,
      p_note: note,
    });
    if (error) return jsonResponse({ error: error.message }, 400);
    const app = decided as App & { user_id: string };
    await admin.from('applications').update({ decided_by: user.id }).eq('id', app.id);
    EdgeRuntime.waitUntil(sendDecisionEmail(app, body.decision === 'approve', note).catch((e) => console.error('apply-chat email', e)));
    return jsonResponse({ application: app });
  }

  // ------------------------------------------------ applicant
  // Signed in after the guest chat: the draft and its answers become theirs.
  if (body.action === 'claim') {
    const from = String(body.guest ?? '');
    if (!UUID.test(from)) return jsonResponse({ claimed: false });
    const { data: draft } = await admin
      .from('applications')
      .select('id, kind, status, full_name, email, chat, answers, decision_note')
      .eq('guest_id', from)
      .eq('kind', 'creator')
      .maybeSingle();
    if (!draft) return jsonResponse({ claimed: false });
    const { data: own } = await admin.from('applications').select('id, status').eq('user_id', user.id).eq('kind', 'creator').maybeSingle();
    if (own && own.status !== 'rejected') {
      // They already have an application on this account: it stands.
      await admin.from('applications').delete().eq('id', draft.id);
      return jsonResponse({ claimed: false });
    }
    if (own) await admin.from('applications').delete().eq('id', own.id);
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const app = draft as App;
    const fullName = app.full_name ?? (String(meta.full_name ?? meta.name ?? '').trim() || null);
    const email = user.email?.toLowerCase() ?? null;
    const { error: moveError } = await admin
      .from('applications')
      .update({ user_id: user.id, guest_id: null, email, full_name: fullName, updated_at: new Date().toISOString() })
      .eq('id', app.id);
    if (moveError) return jsonResponse({ error: moveError.message }, 500);
    app.email = email;
    app.full_name = fullName;
    const s = stateOf(app, user.id);
    try {
      let patch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(app.answers)) {
        patch = { ...patch, ...profilePatch(key, value as string | string[]) };
      }
      await saveProfile(admin, user.id, patch);
      if (app.status === 'draft' && s.chat.answered.includes('done')) await submit(admin, s);
    } catch (e) {
      console.error('apply-chat claim', e instanceof Error ? e.message : e);
      return jsonResponse({ error: 'Could not save your profile' }, 500);
    }
    return jsonResponse({ claimed: true, status: s.app.status });
  }

  const owned = admin.from('applications').select('id, kind, status, full_name, email, chat, answers, decision_note');
  const { data: mine } = await (guestId ? owned.eq('guest_id', guestId) : owned.eq('user_id', user.id));
  const apps = (mine ?? []) as App[];
  const summary = apps.map((a) => ({ id: a.id, kind: a.kind, status: a.status, decision_note: a.decision_note }));

  if (body.action === 'state') {
    const app = kind ? apps.find((a) => a.kind === kind) : null;
    if (!app) return jsonResponse({ applications: summary, has_profile: Boolean(profile) });
    const s = stateOf(app, user.id);
    return jsonResponse({
      applications: summary,
      has_profile: Boolean(profile),
      messages: s.chat.messages,
      pending: s.chat.messages.length
        ? guestId && s.chat.answered.includes('done')
          ? { key: 'done', kind: 'done' }
          : specFor(nextSlot(s))
        : null,
      first_name: s.firstName,
      company_name: String(app.answers.company_name ?? ''),
      progress: progressOf(s),
      status: app.status,
    });
  }

  // An approved company's first visit: start reading their site, once, so
  // the briefs have something to work from. Runs as them (brain-ingest
  // works on the caller's active company).
  if (body.action === 'first_scan') {
    const { data: won } = await admin
      .from('applications')
      .select('company_id, answers')
      .eq('user_id', user.id)
      .eq('kind', 'company')
      .eq('status', 'approved')
      .maybeSingle();
    const website = String((won?.answers as Answers | undefined)?.website ?? '').trim();
    if (!won?.company_id || !website) return jsonResponse({ started: false });
    const { data: ran } = await admin.from('brain_ingest').select('company_id').eq('company_id', won.company_id).maybeSingle();
    if (ran) return jsonResponse({ started: false });
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/brain-ingest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', website: `https://${website}`, import_legacy: false }),
    });
    if (!res.ok) console.error('apply-chat first_scan', res.status, await res.text());
    return jsonResponse({ started: res.ok });
  }

  if (!kind) return jsonResponse({ error: 'expected kind: company or creator' }, 400);

  // The first lines of the chat, said on the website before signing in
  // ("What should I call you?", "Company or creator?"), carried into the
  // conversation so it picks up from there.
  const name = String(body.name ?? '').trim().slice(0, 80) || null;
  const intro = Array.isArray(body.intro)
    ? (body.intro as unknown[])
        .slice(0, 6)
        .map((m) => m as { role?: unknown; text?: unknown; slot?: unknown })
        .filter((m) => (m.role === 'assistant' || m.role === 'user') && typeof m.text === 'string' && m.text.trim())
        .map((m) => ({ role: m.role as 'assistant' | 'user', text: String(m.text).trim().slice(0, 300), slot: String(m.slot ?? 'intro') }))
    : [];


  if (body.action === 'start') {
    const existing = apps.find((a) => a.kind === kind);
    if (existing && existing.status !== 'rejected') return jsonResponse({ application: existing });
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const fullName = name ?? (String(meta.full_name ?? meta.name ?? '').trim() || null);
    const row: Record<string, unknown> = {
      ...(guestId ? { guest_id: guestId } : { user_id: user.id }),
      kind,
      status: 'draft',
      email: user.email?.toLowerCase() ?? null,
      full_name: fullName,
      chat: intro.length ? { messages: intro, answered: [], followups: {} } : {},
      answers: {},
      submitted_at: null,
      decided_at: null,
      decided_by: null,
      decision_note: null,
    };
    const { data, error } = guestId
      ? await admin.from('applications').insert(row).select('*').single()
      : await admin.from('applications').upsert(row, { onConflict: 'user_id,kind' }).select('*').single();
    if (error) return jsonResponse({ error: error.message }, 500);
    return jsonResponse({ application: data });
  }

  // A company signing up on the website gets its workspace at once, with a
  // placeholder name, and goes straight into the onboarding chat (which asks
  // its name, website and everything else). No questions here, no review.
  if (body.action === 'join_company') {
    if (kind !== 'company') return jsonResponse({ error: 'Companies only' }, 400);
    let app = apps.find((a) => a.kind === 'company');
    if (app?.status === 'approved') return jsonResponse({ company_id: (app as App & { company_id?: string }).company_id ?? null });
    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const fullName = name ?? (String(meta.full_name ?? meta.name ?? '').trim() || null);
    const { data: row, error } = await admin
      .from('applications')
      .upsert(
        {
          user_id: user.id,
          kind: 'company',
          status: 'pending',
          email: user.email?.toLowerCase() ?? null,
          full_name: fullName,
          chat: {},
          answers: {},
          submitted_at: new Date().toISOString(),
          decided_at: null,
          decided_by: null,
          decision_note: null,
        },
        { onConflict: 'user_id,kind' },
      )
      .select('*')
      .single();
    if (error || !row) return jsonResponse({ error: error?.message ?? 'Could not sign you up' }, 500);
    app = row as App;
    const { data: approved, error: approveError } = await admin.rpc('approve_application', {
      p_id: app.id,
      p_note: 'Signed up on the website',
    });
    if (approveError) return jsonResponse({ error: approveError.message }, 500);
    const companyId = (approved as { company_id?: string } | null)?.company_id ?? null;
    // Approval counts setup as done; here the onboarding chat is still ahead.
    if (companyId) {
      await admin
        .from('companies')
        .update({ onboarded_at: null, ...(intro.length ? { onboarding_chat: { messages: intro, answered: [], followups: {} } } : {}) })
        .eq('id', companyId);
    }
    await admin
      .from('profiles')
      .update({ onboarded: false, ...(name ? { full_name: name } : {}) })
      .eq('id', user.id);
    await admin.from('leads').insert({
      kind: 'business',
      name: fullName ?? user.email ?? 'New company',
      email: user.email ?? '',
      message: 'Signed up on the website. They are in the onboarding chat now.',
      source: 'apply',
    });
    return jsonResponse({ company_id: companyId });
  }

  if (body.action !== 'turn') return jsonResponse({ error: 'Unknown action' }, 400);
  const app = apps.find((a) => a.kind === kind);
  if (!app) return jsonResponse({ error: 'Start the application first' }, 400);
  if (app.status !== 'draft') return jsonResponse({ error: 'This application is already in' }, 400);
  const s = stateOf(app, user.id);
  if (guestId) {
    if (s.chat.answered.includes('done')) return jsonResponse({ error: 'The conversation is finished' }, 400);
    const turns = Number((app.chat as { turns?: number }).turns ?? 0);
    if (turns >= GUEST_TURNS) return jsonResponse({ error: 'Sign in to keep going' }, 429);
    (s.chat as ChatState & { turns?: number }).turns = turns + 1;
  }

  // 1. Save the answer to the open question.
  let last: { slot: Slot; text: string; mayFollowUp: boolean } | null = null;
  const open = nextSlot(s);
  if (open?.kind === 'closed' && s.chat.messages.some((m) => m.slot === open.key)) {
    return jsonResponse({ error: 'The conversation is finished' }, 400);
  }
  if (body.answer && open && body.answer.slot === open.key) {
    let text = String(body.answer.text ?? '').trim();
    const value = body.answer.value ?? text;
    if (open.key === 'phone') {
      const digits = phoneDigits(text || String(value));
      if (!digits) return jsonResponse({ error: 'Enter your 10 digit phone number.' }, 400);
      text = phoneText(digits);
    }
    try {
      await saveAnswer(admin, s, open, value, text);
    } catch (e) {
      return jsonResponse({ error: e instanceof Error ? e.message : 'Could not save that answer' }, 500);
    }
    s.chat.messages.push({ role: 'user', text: text || (Array.isArray(value) ? value.join(', ') : value), slot: open.key });
    const mayFollowUp = Boolean(open.followUp) && (s.chat.followups[open.key] ?? 0) < 1 && text.length > 0;
    last = { slot: open, text, mayFollowUp };
    s.chat.answered.push(open.key);
  } else if (body.answer && !open) {
    return jsonResponse({ error: 'The conversation is finished' }, 400);
  } else if (s.chat.messages.length && !body.answer && s.chat.messages[s.chat.messages.length - 1].role !== 'user') {
    return jsonResponse({ error: 'Answer the question first' }, 400);
  }

  // A typed question on the explainer is answered, and the explainer asked again.
  const askedBack = last?.slot.key === 'ugc_basics' && body.answer?.value !== 'got_it' && /\?\s*$/.test(last.text);
  if (askedBack && last) s.chat.answered = s.chat.answered.filter((k) => k !== 'ugc_basics');

  const slot = nextSlot(s);

  // 2. Stream the reply.
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let text = '';
      let followedUp = false;
      try {
        // Some lines are fixed words, not the model's: the ending for a country Noni
        // cannot pay in, and a question that carries its own wording. A question they
        // asked back is still answered by the model.
        // In the app a creator's chat ends without a model line: a guest signs in, anyone else goes straight in.
        const ending = body.in_app === true && slot?.kind === 'done' && s.app.kind === 'creator' ? (guestId ? SIGN_IN : YOU_ARE_IN) : null;
        const fixed = slot?.kind === 'closed' ? UNAVAILABLE : ending ?? (slot?.say && !askedBack ? slot.say : null);
        if (fixed) {
          text = fixed;
          // The app opens the moment a signed-in creator finishes, so it asks for no closing line to be written out.
          if (!(fixed === YOU_ARE_IN && body.no_ending === true)) controller.enqueue(sse({ type: 'delta', text }));
        } else {
        const client = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY') || Deno.env.get('ANTHROPIC-TEST-KEY') }); /* main key first since 2026-12-09 (it has credits again); the test key is only a fallback */
        const history: Anthropic.MessageParam[] = [];
        for (const m of s.chat.messages.slice(-16)) {
          const role = m.role === 'assistant' ? 'assistant' : 'user';
          if (history.length && history[history.length - 1].role === role) {
            history[history.length - 1] = { role, content: `${history[history.length - 1].content}\n\n${m.text}` };
          } else history.push({ role, content: m.text });
        }
        let instruction = turnInstruction(s, slot, last);
        if (guestId && slot?.kind === 'done') {
          instruction +=
            body.in_app === true
              ? '\n\nThey have no account yet. Do not say they are in. One short line reacting to their last answer, then end with exactly this sentence: Now sign in with Google to save your progress.'
              : '\n\nThey have no account yet. Instead of saying they are in, say their profile is done and the last step is saving it with Google. Two short sentences. Do not mention the app.';
        }
        if (!guestId && body.in_app === true && slot?.kind === 'done') {
          instruction +=
            '\n\nThey are already in the Noni app. Instead of telling them to get the app, say their profile is done and they can browse campaigns now. Two short sentences.';
        }
        if (body.in_app === true && slot?.key === 'age' && !last) {
          instruction +=
            '\n\nThe app already said hi, that you are Noni and that a few questions are coming. Do not say any of that again and do not explain what Noni is. Say their first name once, then ask how old they are and say some campaigns are 18+. Under 20 words.';
        }
        if (askedBack) instruction += '\n\nThey asked a question about UGC. Answer it plainly in one or two sentences, then ask if they are in.';
        if (history.length && history[history.length - 1].role === 'user') {
          history[history.length - 1] = {
            role: 'user',
            content: `${history[history.length - 1].content}\n\n<turn_instructions>\n${instruction}\n</turn_instructions>`,
          };
        } else {
          if (history.length === 0 || history[0].role !== 'user') history.unshift({ role: 'user', content: '(The chat opens.)' });
          history.push({ role: 'user', content: `<turn_instructions>\n${instruction}\n</turn_instructions>` });
        }

        const asked = Date.now();
        const response = client.messages.stream({
          model: MODEL,
          max_tokens: 600,
          thinking: { type: 'disabled' },
          output_config: { effort: 'low' },
          system: SYSTEM,
          ...(last?.mayFollowUp ? { tools: [FOLLOW_UP_TOOL], tool_choice: { type: 'auto' } } : {}),
          messages: history,
        } as Anthropic.MessageStreamParams);

        for await (const event of response) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            text += event.delta.text;
            controller.enqueue(sse({ type: 'delta', text: event.delta.text }));
          }
        }
        const final = await response.finalMessage();
        logAiRun({ task: 'apply.chat', tier: 'fast', model: final.model, companyId: null, tokens: tokensOf(final.usage), latencyMs: Date.now() - asked, stopReason: final.stop_reason });
        if (final.stop_reason === 'refusal') throw new Error('refused');
        const followUp = final.content.find((b) => b.type === 'tool_use' && b.name === 'follow_up') as
          | { input?: { question?: unknown } }
          | undefined;
        followedUp = Boolean(followUp);
        // The tool call ends the turn, so a message that only announced the
        // follow-up ("I'll ask for a bit more.") would never ask it: add it.
        const question = String(followUp?.input?.question ?? '').replace(/\s*[—–]\s*/g, ', ').trim();
        if (followedUp && question && !/\?\s*$/.test(text.trim())) {
          const add = (text.trim() ? ' ' : '') + question;
          text += add;
          controller.enqueue(sse({ type: 'delta', text: add }));
        }
        }
      } catch (e) {
        console.error('apply-chat model', e instanceof Error ? e.message : e);
        if (!text.trim()) {
          text = !slot ? 'You are all set.' : guestId && slot.kind === 'done' ? SIGN_IN : fallbackLine(slot, s);
          controller.enqueue(sse({ type: 'delta', text }));
        }
      }

      let pendingSlot = slot;
      if (followedUp && last) {
        s.chat.answered = s.chat.answered.filter((k) => k !== last!.slot.key);
        s.chat.followups[last.slot.key] = (s.chat.followups[last.slot.key] ?? 0) + 1;
        pendingSlot = last.slot;
      }
      const clean = text.replace(/\s*[—–]\s*/g, ', ').trim();
      s.chat.messages.push({ role: 'assistant', text: clean, slot: pendingSlot?.key ?? 'end' });
      try {
        if (pendingSlot?.kind === 'done') {
          s.chat.answered.push('done');
          // A guest's application goes in once they sign in (claim).
          if (guestId) await saveApp(admin, s);
          else await submit(admin, s);
        } else await saveApp(admin, s);
      } catch (e) {
        console.error('apply-chat save', e instanceof Error ? e.message : e);
      }
      controller.enqueue(
        sse({
          type: 'done',
          pending: pendingSlot?.kind === 'done' ? { key: 'done', kind: 'done' } : specFor(pendingSlot),
          progress: progressOf(s),
          status: s.app.status,
        }),
      );
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { ...corsHeaders, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  });
});
