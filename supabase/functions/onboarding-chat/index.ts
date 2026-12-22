// The onboarding conversation on the web (/onboarding).
//
// A new company admin talks to Noni the way they would talk to a UGC agency
// on a first call. The agenda is fixed and lives here (AGENDA): this code
// decides which question comes next from what is already saved, and saves
// every answer to the same places the old form did. The model only writes
// the words: it reacts to the last answer, uses what the site scan found,
// and may ask one follow-up when a written answer is too thin to brief a
// creator from. The reply streams as server-sent events.
//
// POST { action: 'state' }
//   200 { messages: [{ role, text, slot }], pending: SlotSpec | null,
//         first_name, company_name }
// POST { action: 'turn', answer?: { slot, value: string | string[], text } }
//   200 text/event-stream, one JSON object per `data:` line:
//     { type: 'delta', text }          words as they are written
//     { type: 'done', pending }        the input to show next (null at the end)
//     { type: 'error', message }
//   With no answer and an empty conversation it opens with a greeting.
//
// Company admins of the active company only (and the platform admin).

import Anthropic from 'npm:@anthropic-ai/sdk@1.10.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

import { addManualFact, loadLiveFacts, type CompanySnapshot } from '../_shared/ai/brain.ts';
import { aiCompany, aiCompanyFor, assertUnderAiCap, logAiRun, tokensOf } from '../_shared/ai/spend.ts';
import { renderRetrieved } from '../_shared/ai/brainCore.ts';
import { generate } from '../_shared/ai/llm.ts';
import { adminClient, authenticate, corsHeaders, handleCors, jsonResponse } from '../_shared/wp8.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const MODEL = Deno.env.get('NONI_ONBOARDING_CHAT_MODEL') ?? 'claude-haiku-5-5';

// ---------------------------------------------------------------- agenda

type Option = { value: string; label: string };
type SlotKind = 'choice' | 'multi' | 'text' | 'summary' | 'done';

type Slot = {
  key: string;
  kind: SlotKind;
  /** What the message has to get across or ask, for the model. */
  ask: string;
  options?: Option[];
  placeholder?: string;
  /** Written answers only: the model may ask one follow-up. */
  followUp?: boolean;
  /** Skip the slot when this says so. */
  when?: (s: State) => boolean;
  /** Choices written from the site scan (companies.onboarding_options). */
  dynamic?: CompanyKey;
  /** Fixed choices added after the written ones. */
  extra?: Option[];
};

type CompanyKey = 'sells' | 'audience' | 'price' | 'cta' | 'never_say';
const COMPANY_KEYS: CompanyKey[] = ['sells', 'audience', 'price', 'cta', 'never_say'];
/** The ones still asked in the chat (price and next step are no longer asked). */
const ASKED_KEYS: CompanyKey[] = [];

/** The input the web shows under the newest message. */
export type SlotSpec = {
  key: string;
  kind: SlotKind;
  options?: Option[];
  placeholder?: string;
  /** A draft answer taken from the site, offered as "That's right". */
  draft?: string;
};

/** The name a company gets when someone signs up on the website, before the chat asks for the real one. */
const isPlaceholderName = (name: string): boolean => !name.trim() || name.trim() === 'New company';

/** They (or their team) run the campaigns; false once they hand it to Noni. */

const AGENDA: Slot[] = [
  // Who they are and which company. Someone who signs up on the website
  // brings only their Google account, so the chat just asks: their name (if
  // Google had none), the company, its website, their role. An invited
  // company already has its name and website, so those are skipped or
  // confirmed.
  {
    key: 'your_name',
    when: (s) => !s.firstName,
    kind: 'text',
    ask: 'Ask their first name.',
    placeholder: 'Your name',
  },
  {
    key: 'company_name',
    when: (s) => isPlaceholderName(s.companyName),
    kind: 'text',
    ask: 'Ask what their company is called.',
    placeholder: 'Company name',
  },
  {
    key: 'website',
    kind: 'text',
    ask: 'Ask for their company website (if one is on file, ask them to confirm it).',
    placeholder: 'yourcompany.com',
  },
  {
    key: 'role',
    kind: 'choice',
    ask: 'Ask what their role is at the company.',
    options: [
      { value: 'Founder', label: 'Founder' },
      { value: 'Marketing', label: 'Marketing' },
      { value: 'Growth', label: 'Growth' },
      { value: 'Something else', label: 'Something else' },
    ],
  },
  {
    key: 'goal',
    kind: 'choice',
    ask: 'Ask what the videos should do first for them.',
    options: [
      { value: 'signups', label: 'Accounts and sales' },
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
    ask: 'Ask how many creators they want posting. Mention Noni finds and manages them.',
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
  // No questions about the brand itself (what it does, who it sells to,
  // voice, what to never say or always show, competitors): the site scan
  // reads all of that, and a company should see campaigns without being
  // quizzed first.
  // Every company books a call with the founders next, where the plan and
  // the creator budget are agreed. A company ops invited with a plan already
  // in place goes straight to its dashboard.
  {
    key: 'done',
    when: (s) => !s.planSet,
    kind: 'done',
    ask: 'Close in one or two short sentences: thank them by first name, that is everything Noni needs, and the last step is booking a quick call with the founders on the next screen.',
  },
  {
    key: 'done',
    when: (s) => s.planSet,
    kind: 'done',
    ask: 'Close in one short sentence: thank them by first name, that is everything Noni needs.',
  },
];

// ---------------------------------------------------------------- state

type ChatMessage = { role: 'assistant' | 'user'; text: string; slot: string };
type ChatState = { messages: ChatMessage[]; answered: string[]; followups: Record<string, number> };

type State = {
  companyId: string;
  userId: string;
  firstName: string;
  companyName: string;
  website: string;
  chat: ChatState;
  suggestions: Record<string, { text: string }>;
  snapshot: CompanySnapshot | null;
  answers: Record<string, { answer: string }>;
  options: CompanyOptions;
  /** companies.intake.campaigns_run_by: 'noni' | 'me' | 'team'. */
  runBy: string;
  /** A plan is already in place (bought, or set by ops on an invite): no plan or call step after the chat. */
  planSet: boolean;
};

type CompanyOptions = Partial<Record<CompanyKey, string[]>> & { status?: 'generating' | 'ready'; at?: string };

async function loadState(admin: SupabaseClient, companyId: string, userId: string): Promise<State> {
  const [{ data: company }, { data: profile }, { data: survey }, { data: billing }] = await Promise.all([
    admin.from('companies').select('name, website, onboarding_chat, onboarding_options, intake').eq('id', companyId).maybeSingle(),
    admin.from('profiles').select('full_name').eq('id', userId).maybeSingle(),
    admin.from('brain_survey').select('suggestions, snapshot, answers').eq('company_id', companyId).maybeSingle(),
    admin.from('company_billing').select('subscription_status, subscription_plan, billing_simulated').eq('company_id', companyId).maybeSingle(),
  ]);
  const raw = (company?.onboarding_chat ?? {}) as Partial<ChatState>;
  return {
    companyId,
    userId,
    firstName: String(profile?.full_name ?? '').trim().split(/\s+/)[0] ?? '',
    companyName: String(company?.name ?? 'your company'),
    website: String(company?.website ?? ''),
    chat: { messages: raw.messages ?? [], answered: raw.answered ?? [], followups: raw.followups ?? {} },
    suggestions: (survey?.suggestions ?? {}) as Record<string, { text: string }>,
    snapshot: (survey?.snapshot ?? null) as CompanySnapshot | null,
    answers: (survey?.answers ?? {}) as Record<string, { answer: string }>,
    options: (company?.onboarding_options ?? {}) as CompanyOptions,
    runBy: String((company?.intake as { campaigns_run_by?: unknown } | null)?.campaigns_run_by ?? ''),
    planSet:
      Boolean(billing?.billing_simulated) ||
      (Boolean(billing?.subscription_plan) && ['active', 'trialing'].includes(String(billing?.subscription_status ?? ''))),
  };
}

function nextSlot(s: State): Slot | null {
  return AGENDA.find((slot) => !s.chat.answered.includes(slot.key) && (slot.when ? slot.when(s) : true)) ?? null;
}

/** A site as people say it: www.inkbound.ai. */
function wwwHost(url: string): string {
  const host = url.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!host) return '';
  return host.startsWith('www.') ? host : `www.${host}`;
}

/** How far along they are: answered questions out of all of them. */
function progressOf(s: State): { at: number; total: number } {
  const asked = AGENDA.filter((x) => x.kind !== 'done' && (x.when ? x.when(s) : true));
  return { at: asked.filter((x) => s.chat.answered.includes(x.key)).length, total: asked.length };
}

function specFor(slot: Slot | null, s: State): SlotSpec | null {
  if (!slot) return null;
  const draft = slot.kind === 'text' ? s.suggestions[slot.key]?.text : undefined;
  const written = slot.dynamic ? (s.options[slot.dynamic] ?? []).map((l) => ({ value: l, label: l })) : [];
  const options = slot.dynamic ? [...written, ...(slot.extra ?? [])] : slot.options;
  return {
    key: slot.key,
    // With nothing written for it, a company question is answered in words.
    kind: slot.dynamic && !written.length ? 'text' : slot.kind,
    ...(options && options.length ? { options } : {}),
    // No guessing: only a website already on file is offered to confirm.
    ...(slot.key === 'website' && s.website ? { draft: wwwHost(s.website) } : draft ? { draft } : {}),
    ...(slot.placeholder ? { placeholder: slot.placeholder } : {}),
  };
}

// ---------------------------------------------------------------- saving answers

async function saveAnswer(
  admin: SupabaseClient,
  s: State,
  slot: Slot,
  value: string | string[],
  text: string,
): Promise<void> {
  const one = Array.isArray(value) ? value[0] ?? '' : value;
  const mergeIntake = async (patch: Record<string, unknown>) => {
    const { data } = await admin.from('companies').select('intake').eq('id', s.companyId).maybeSingle();
    await admin
      .from('companies')
      .update({ intake: { ...((data?.intake as Record<string, unknown>) ?? {}), ...patch } })
      .eq('id', s.companyId);
  };
  switch (slot.key) {
    case 'role':
      await admin.from('companies').update({ admin_role: one }).eq('id', s.companyId);
      return;
    case 'your_name': {
      const name = text.trim().slice(0, 80);
      if (name) {
        await admin.from('profiles').update({ full_name: name }).eq('id', s.userId);
        s.firstName = name.split(/\s+/)[0] ?? name;
      }
      return;
    }
    case 'company_name': {
      const name = text.trim().slice(0, 80);
      if (name) {
        await admin.from('companies').update({ name }).eq('id', s.companyId);
        s.companyName = name;
      }
      return;
    }
    case 'looking_for': {
      const dfy = one === 'dfy';
      const { data } = await admin.from('companies').select('intake').eq('id', s.companyId).maybeSingle();
      const intake = (data?.intake as Record<string, unknown>) ?? {};
      const firstCall = dfy && !intake.call_requested_at;
      await admin
        .from('companies')
        .update({
          intake: {
            ...intake,
            campaigns_run_by: dfy ? 'noni' : 'me',
            ...(firstCall ? { call_requested_at: new Date().toISOString() } : {}),
          },
          manager_count: dfy ? 0 : 1,
          self_is_manager: !dfy,
        })
        .eq('id', s.companyId);
      s.runBy = dfy ? 'noni' : 'me';
      if (firstCall) {
        // The founders hear about it at once (notify-lead).
        const { data: who } = await admin.auth.admin.getUserById(s.userId);
        await admin.from('leads').insert({
          kind: 'call',
          name: s.firstName || who.user?.email || 'New company',
          email: who.user?.email ?? '',
          company: s.companyName,
          website: s.website || null,
          message: 'Wants the Noni team to run their UGC. They book the call on the next screen.',
          source: 'onboarding',
        });
      }
      return;
    }
    case 'website': {
      const site = text.trim();
      if (site) {
        await admin.from('companies').update({ website: site }).eq('id', s.companyId);
        s.website = site;
      }
      return;
    }
    case 'goal':
    case 'creators_wanted':
    case 'monthly_budget':
    case 'launch':
    case 'voice':
    case 'must_show':
    case 'competitors':
      await mergeIntake({ [slot.key]: one });
      return;
    case 'platforms':
      await mergeIntake({ platforms: Array.isArray(value) ? value : [value] });
      return;
    case 'does_ugc':
      await admin.from('companies').update({ does_ugc: one === 'yes' }).eq('id', s.companyId);
      return;
    case 'runs_campaigns':
      // 'noni': Noni's team runs the campaigns, nobody of theirs to invite.
      await admin
        .from('companies')
        .update({ manager_count: one === 'noni' ? 0 : 1, self_is_manager: one === 'me' })
        .eq('id', s.companyId);
      await mergeIntake({ campaigns_run_by: one });
      s.runBy = one;
      return;
    default:
      if (slot.dynamic) {
        const picks = (Array.isArray(value) ? value : [value]).map((v) => String(v).trim()).filter((v) => v && v !== 'none');
        await mergeIntake({ [slot.key]: Array.isArray(value) ? picks : picks[0] ?? '' });
        // What they picked is what the company says: confirmed records the
        // briefs are written from. Made in the background.
        EdgeRuntime.waitUntil(saveCompanyFacts(admin, s, slot.dynamic, picks).catch((e) =>
          console.error('onboarding-chat facts', e instanceof Error ? e.message : e)
        ));
      }
  }
}

async function saveCompanyFacts(admin: SupabaseClient, s: State, key: CompanyKey, picks: string[]): Promise<void> {
  for (const pick of picks) {
    const input =
      key === 'sells'
        ? { entity_type: 'product' as const, title: s.companyName, data: { name: s.companyName, one_liner: pick } }
        : key === 'audience'
          ? { entity_type: 'persona' as const, title: pick.slice(0, 80), data: { label: pick, situation: pick } }
          : key === 'price'
            ? { entity_type: 'offer' as const, title: 'Price', data: { kind: 'pricing', terms: pick } }
            : key === 'cta'
              ? { entity_type: 'offer' as const, title: 'What to do next', data: { kind: 'cta', terms: pick } }
              : { entity_type: 'compliance' as const, title: pick.slice(0, 80), data: { rule: pick } };
    await addManualFact(admin, s.companyId, input, s.userId);
  }
}

const OPTIONS_SYSTEM = `You are setting up a UGC campaign for a company. From what a scan of its website found, write the answer choices a busy founder will tap in a chat. Each choice is a short, plain line (under 12 words), specific to this company, in their own terms. No dashes, no hype, no emoji.

sells: three different ways to say what the company does, each a full line a founder would agree with (for example "Turns a full game into a highlight video").
audience: two to four specific groups it sells to, concrete enough to brief a creator (for example "High school players chasing a college spot", "College players looking to transfer", "Parents of recruits").
never_say: three or four things a creator in this category must never claim or show (for example "Guarantee a scholarship", "Show a real player's private data").`;

/** Writes the company question choices once, from whatever the scan has so far. */
async function ensureOptions(admin: SupabaseClient, s: State, wait: boolean): Promise<void> {
  if (s.options.status === 'ready') return;
  const fresh = s.options.status === 'generating' && Date.now() - Date.parse(s.options.at ?? '') < 60_000;
  if (fresh && !wait) return;
  if (fresh && wait) {
    // Another request is writing them; wait for it.
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const { data } = await admin.from('companies').select('onboarding_options').eq('id', s.companyId).maybeSingle();
      const o = (data?.onboarding_options ?? {}) as CompanyOptions;
      if (o.status === 'ready') {
        s.options = o;
        return;
      }
    }
    return;
  }

  let facts = await loadLiveFacts(admin, s.companyId);
  if (!facts.length) {
    if (!wait) return;
    // The scan is still reading the site; give it a little longer.
    for (let i = 0; i < 20 && !facts.length; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      facts = await loadLiveFacts(admin, s.companyId);
    }
    if (!facts.length) return;
  }
  await admin
    .from('companies')
    .update({ onboarding_options: { status: 'generating', at: new Date().toISOString() } })
    .eq('id', s.companyId);
  try {
    const list = { type: 'array', items: { type: 'string' } };
    const { data } = await generate<Record<CompanyKey, string[]>>({
      task: 'onboarding.options',
      tier: 'fast',
      system: OPTIONS_SYSTEM,
      context: [`Company: ${s.companyName}${s.website ? `\nWebsite: ${wwwHost(s.website)} (use exactly this in any choice that names the site)` : ''}\n\nRecords from the site\n${renderRetrieved(facts.filter((f) => f.usage !== 'blocked'), new Date())}`],
      input: 'Write the choices.',
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ASKED_KEYS,
        properties: Object.fromEntries(ASKED_KEYS.map((k) => [k, list])),
      },
      maxTokens: 1500,
      companyId: s.companyId,
      timeoutMs: 45_000,
    });
    const clean = (xs: string[] | undefined, n: number) =>
      [...new Set((xs ?? []).map((x) => x.replace(/\s*[—–]\s*/g, ', ').trim()).filter(Boolean))].slice(0, n);
    const options: CompanyOptions = {
      status: 'ready',
      at: new Date().toISOString(),
      sells: clean(data.sells, 3),
      audience: clean(data.audience, 4),
      never_say: clean(data.never_say, 4),
    };
    await admin.from('companies').update({ onboarding_options: options }).eq('id', s.companyId);
    s.options = options;
  } catch (e) {
    console.error('onboarding-chat options', e instanceof Error ? e.message : e);
    await admin.from('companies').update({ onboarding_options: {} }).eq('id', s.companyId);
  }
}

async function saveChat(admin: SupabaseClient, s: State): Promise<void> {
  // Keep the stored conversation bounded; the model only ever sees the tail.
  const chat = { ...s.chat, messages: s.chat.messages.slice(-80) };
  await admin.from('companies').update({ onboarding_chat: chat }).eq('id', s.companyId);
}

// ---------------------------------------------------------------- the model

const SYSTEM = `You are Noni, the strategist at a UGC agency, on a first call with a new client in a chat. You are warm, sharp and quick, like the best account lead they have ever worked with. Each turn the app tells you what to ask next; your job is the words.

How you write:
- Short. Under 25 words per message. At most one quick line reacting to what they said, then the question. Most messages should just be the next question with a few words of context.
- The person is busy and deciding whether Noni is worth it. Every message should move fast and feel like momentum, never like a form.
- A reaction must be specific to their business, never generic praise ("Great!", "Love it", "Awesome"). Do not repeat their answer back to them.
- Plain words. No em dashes or en dashes, no emoji, no exclamation marks, no hype words, no filler ("seamless", "empower", "unlock", "game-changer", "dive in", "elevate").
- Never invent facts about their company. Use only what they said and anything known about the company given below.
- Never assume the company has an app; do not mention downloads or installs unless they said so.
- Never ask about budget, spend, price or plans. Money is settled on a call, not in this chat. Noni has no free plan, free trial or free start, so never offer or mention one.
- The answer choices are shown to them as buttons under your message. NEVER list, name or paraphrase choices in your message (no "X, Y, or Z?"); just ask the question.
- Address them as "you". Use their first name only in your first message and rarely after that, never in two messages in a row. Refer to the company by name.
- Do not include internal or system XML tags in your response.`;

const FOLLOW_UP_TOOL = {
  name: 'follow_up',
  description:
    'Call this after your message when, instead of moving on, your message asked one follow-up about their last written answer because it was too thin or vague to brief a creator from. Do not call it when you moved on to the next question.',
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

function siteContext(s: State): string {
  const snap = s.snapshot;
  if (!snap) return 'Nothing is known about the company beyond what they said. Never say you are reading or scanning their site.';
  const lines = [
    snap.sells ? `Sells: ${snap.sells.text}` : '',
    snap.audience ? `For: ${snap.audience.text}` : '',
    snap.viral ? `Viral feature: ${snap.viral.text}` : '',
    snap.features.length ? `Features: ${snap.features.map((f) => f.title).join(', ')}` : '',
  ].filter(Boolean);
  return lines.length ? `What the site scan found:\n${lines.join('\n')}` : 'Nothing is known about the company beyond what they said. Never say you are reading or scanning their site.';
}

function turnInstruction(s: State, slot: Slot | null, last: { slot: Slot; text: string; mayFollowUp: boolean } | null): string {
  const parts = [`Company: ${s.companyName}. Person: ${s.firstName || 'unknown name'}.`, siteContext(s)];
  if (s.website) parts.push(`Website on file: ${wwwHost(s.website)} (always write a website with the www. in front, like this)`);
  if (last) {
    parts.push(`They just answered "${last.slot.key}": ${last.text}`);
    if (last.mayFollowUp) {
      parts.push(
        'If that answer is too thin or vague to brief a creator from (a creator could not film or say it), ask ONE short, specific follow-up about it instead of moving on, and call the follow_up tool. Otherwise move on.',
      );
    }
  }
  // Picking the chat up after sign up (the basics were asked there): the
  // first message still says hello before its question.
  if (slot && s.chat.messages.length === 0) {
    parts.push(
      'This is the first message. Say hi with their first name, say you are Noni, and say you have a few quick questions before we get started (use those words). Then go straight into the question below. Under 30 words.',
    );
  }
  if (slot) {
    parts.push(`Next: ${slot.ask}`);
    const draft = slot.kind === 'text' ? s.suggestions[slot.key]?.text : undefined;
    if (draft) parts.push(`Draft from their site for this question: ${draft}`);
  }
  return parts.join('\n\n');
}

// ---------------------------------------------------------------- handler

function sse(obj: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(obj)}\n\n`);
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;

  const admin = adminClient();
  const caller = await authenticate(req, admin);
  if (!caller || caller.kind !== 'user') return jsonResponse({ error: 'unauthorized' }, 401);
  if (!caller.companyAdmin && !caller.platformAdmin) return jsonResponse({ error: 'Company admins only' }, 403);
  if (!caller.companyId) return jsonResponse({ error: 'No active company' }, 400);
  aiCompany(caller.companyId);
  const body = ((await req.json().catch(() => null)) ?? {}) as {
    action?: string;
    answer?: { slot?: string; value?: string | string[]; text?: string };
  };

  const s = await loadState(admin, caller.companyId, caller.userId);

  // A conversation saved mid-way can end on a question that is no longer
  // next (a question since removed, like the old price one). Drop it, so the
  // page asks for the real next question instead of showing the old words
  // over the new choices.
  {
    const lastMsg = s.chat.messages[s.chat.messages.length - 1];
    const next = nextSlot(s);
    if (lastMsg?.role === 'assistant' && next && lastMsg.slot !== next.key && lastMsg.slot !== 'end' && !lastMsg.slot?.startsWith('intro')) {
      s.chat.messages.pop();
      await saveChat(admin, s);
    }
  }

  if (body.action === 'state') {
    // An open company question with no choices yet (they were reset or
    // never written): write them now, so it never shows without buttons.
    const open = s.chat.messages.length ? nextSlot(s) : null;
    if (open?.dynamic && s.options.status !== 'ready') await ensureOptions(admin, s, true);
    // A finished conversation still shows its way out (Go to dashboard) when
    // reopened; without this a reload left it on the last words, stuck.
    const finished = s.chat.messages.length > 0 && !open && s.chat.messages[s.chat.messages.length - 1].role === 'assistant';
    return jsonResponse({
      messages: s.chat.messages,
      pending: finished ? { key: 'done', kind: 'done' } : s.chat.messages.length ? specFor(open, s) : null,
      first_name: s.firstName,
      company_name: s.companyName,
      progress: progressOf(s),
    });
  }
  if (body.action !== 'turn') return jsonResponse({ error: 'Unknown action' }, 400);

  // 1. Save the answer to the slot that was open.
  let last: { slot: Slot; text: string; mayFollowUp: boolean } | null = null;
  const open = nextSlot(s);
  if (body.answer && open && body.answer.slot === open.key) {
    const text = String(body.answer.text ?? '').trim();
    const value = body.answer.value ?? text;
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
    // Nothing new to say: the last message is still waiting for an answer.
    return jsonResponse({ error: 'Answer the question first' }, 400);
  }

  const slot = nextSlot(s);

  // The company questions need their choices. Written ahead in the
  // background once the site is being read, waited for if not ready yet.
  if (slot?.dynamic) await ensureOptions(admin, s, true);
  // No brand questions are asked any more, so no choices are written ahead.

  // 2. Stream the reply.
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let text = '';
      let followedUp = false;
      try {
        const client = new Anthropic();
        const history: Anthropic.MessageParam[] = [];
        for (const m of s.chat.messages.slice(-16)) {
          const role = m.role === 'assistant' ? 'assistant' : 'user';
          if (history.length && history[history.length - 1].role === role) {
            history[history.length - 1] = { role, content: `${history[history.length - 1].content}\n\n${m.text}` };
          } else history.push({ role, content: m.text });
        }
        // The turn's instruction rides on a user turn, after the history.
        const instruction = turnInstruction(s, slot, last);
        if (history.length && history[history.length - 1].role === 'user') {
          history[history.length - 1] = {
            role: 'user',
            content: `${history[history.length - 1].content}\n\n<turn_instructions>\n${instruction}\n</turn_instructions>`,
          };
        } else {
          if (history.length === 0 || history[0].role !== 'user') history.unshift({ role: 'user', content: '(The chat opens.)' });
          history.push({ role: 'user', content: `<turn_instructions>\n${instruction}\n</turn_instructions>` });
        }

        await assertUnderAiCap(aiCompanyFor(caller.companyId));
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
        logAiRun({ task: 'onboarding.chat', tier: 'fast', model: final.model, companyId: caller.companyId, tokens: tokensOf(final.usage), latencyMs: Date.now() - asked, stopReason: final.stop_reason });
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
      } catch (e) {
        console.error('onboarding-chat model', e instanceof Error ? e.message : e);
        // The conversation must never stall on a model error: fall back to plain wording.
        if (!text.trim()) {
          text = slot ? fallbackLine(slot, s) : 'You are all set.';
          controller.enqueue(sse({ type: 'delta', text }));
        }
      }

      // A follow-up keeps the same question open, once.
      let pendingSlot = slot;
      if (followedUp && last) {
        s.chat.answered = s.chat.answered.filter((k) => k !== last!.slot.key);
        s.chat.followups[last.slot.key] = (s.chat.followups[last.slot.key] ?? 0) + 1;
        pendingSlot = last.slot;
      }
      const clean = text.replace(/\s*[—–]\s*/g, ', ').trim();
      s.chat.messages.push({ role: 'assistant', text: clean, slot: pendingSlot?.key ?? 'end' });
      // The closing message needs no answer.
      if (pendingSlot?.kind === 'done') s.chat.answered.push('done');
      await saveChat(admin, s).catch((e) => console.error('onboarding-chat save', e));
      const spec = specFor(pendingSlot, s);
      if (followedUp && spec) delete spec.draft;
      controller.enqueue(
        sse({ type: 'done', pending: pendingSlot?.kind === 'done' ? { key: 'done', kind: 'done' } : spec, progress: progressOf(s) }),
      );
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { ...corsHeaders, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  });
});

/** Plain wording for when the model cannot be reached. */
function fallbackLine(slot: Slot, s: State): string {
  const lines: Record<string, string> = {
    website: "What's your website?",
    goal: 'What should the videos do first?',
    platforms: 'Where should the videos go?',
    creators_wanted: 'How many creators do you want posting?',
    monthly_budget: "What's your monthly UGC budget?",
    launch: 'When do you want the first videos live?',
    does_ugc: 'Do you already work with creators?',
    runs_campaigns: 'Who will run it day to day on your side?',
    company_name: "What's your company called?",
    your_name: "What's your first name?",
    role: "What's your role?",
    looking_for: 'What are you looking for?',
    sells: `Which line says best what ${s.companyName} does?`,
    audience: 'Who are you selling to?',
    price: 'What does it cost?',
    cta: 'What should a viewer do right after watching?',
    never_say: 'Anything creators must never say or show?',
    voice: 'How should creators sound?',
    must_show: 'What does every video have to show or say?',
    competitors: 'Who do you compete with?',
    summary: "That's everything. Here's what I understood about your company.",
    done: "You're all set.",
  };
  return lines[slot.key] ?? 'Next question.';
}
