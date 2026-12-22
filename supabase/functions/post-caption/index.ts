// The caption for one creator's post. Every post gets its own: written from
// what that post says, checked against every other caption in the company,
// never an ad (see _shared/ai/postCaption.ts). Works for a post made from a
// guided brief, from an outline, or from nothing but the creator's own video.
//
// Called by the creator's app when a post is ready to send and when they ask
// for a new one, by a manager, and by post-approved before anything is
// published: a post never goes out with no caption or with someone else's.
//
// Body: { assignment_id, again?, check?, must?, said?, on_screen? }
//   again      write a new one even when the post has one
//   check      keep the caption the post has unless it matches another creator's
//   must       the post is due on its last try: when the writer gives nothing, a plain one from the post's own words
//   said, on_screen   what the post says, from the app, when it is not saved yet
// Reply: { caption }  |  { error }
import { adminClient, authenticate, handleCors, jsonResponse } from '../_shared/wp8.ts';
import { aiCompany } from '../_shared/ai/spend.ts';
import { LlmSpendCapError } from '../_shared/ai/llm.ts';
import { loadCompanySnapshot } from '../_shared/ai/brain.ts';
import { isManagerOf } from '../_shared/membership.ts';
import { extractHashtags } from '../_shared/copyVariance.ts';
import { captionBody, captionClashes, captionKey, captionRepeats, fillHashtags, joinCaption, pickHashtags, plainCaption, suggestTags, TAG_COUNT, writeCaption, type CaptionMaterial } from '../_shared/ai/postCaption.ts';

type Admin = ReturnType<typeof adminClient>;
type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A creator may still change the caption until the post is approved. */
const OPEN = ['assigned', 'recorded', 'submitted', 'changes_requested'];
/** Captions of other posts the new one is checked against. */
const TAKEN_LIMIT = 80;
/** Captions already given for the brief, newest first. */
const GIVEN_LIMIT = 1000;
/** Writes tried when the words are taken by another creator in the same moment. */
const WRITE_TRIES = 2;

/** The words on screen in a saved edit: text overlays on a video, text boxes on each slide. */
function documentTexts(doc: unknown): string[] {
  if (!isRec(doc)) return [];
  const out: string[] = [];
  for (const o of list(doc.overlays)) if (isRec(o) && o.kind === 'text' && str(o.text)) out.push(str(o.text));
  for (const s of list(doc.slides)) if (isRec(s)) for (const b of list(s.boxes)) if (isRec(b) && str(b.text)) out.push(str(b.text));
  return out;
}

/** What the creator said, when Edit my video heard it: every take's words in order. */
function documentWords(doc: unknown): string {
  const words = isRec(doc) && isRec(doc.autoEdit) && isRec(doc.autoEdit.words) ? doc.autoEdit.words : null;
  if (!words) return '';
  return Object.values(words)
    .flatMap((take) => list(take).map((w) => (Array.isArray(w) && typeof w[0] === 'string' ? w[0] : '')))
    .filter(Boolean)
    .join(' ');
}

/** A brief's clips as what is on screen and what is said. */
function clipTexts(clips: unknown): { onScreen: string[]; said: string } {
  const onScreen: string[] = [];
  const said: string[] = [];
  for (const c of list(clips)) {
    if (!isRec(c)) continue;
    const texts = isRec(c.doc) ? list(c.doc.texts).map((t) => (isRec(t) ? str(t.text) : '')).filter(Boolean) : [];
    if (texts.length) onScreen.push(...texts);
    else if (str(c.onScreen)) onScreen.push(str(c.onScreen));
    if (str(c.text)) said.push(str(c.text));
  }
  return { onScreen, said: said.join(' ') };
}

/** The brief every caption of this post is counted under: the library brief many creators share, else the post's own. */
function briefKey(a: Rec): string {
  return str(a.library_brief_id) || str(a.brief_id) || str(a.id);
}

async function material(
  admin: Admin,
  a: Rec,
  hints: { said: string; onScreen: string[] },
): Promise<{ m: CaptionMaterial; allowedTags: string[]; masterCaption: string; others: string[] }> {
  const companyId = a.company_id as string;
  const libraryId = str(a.library_brief_id);
  const [briefRes, libRes, variantRes, projectRes, companyRes, profileRes, snapshot, takenRes, givenRes] = await Promise.all([
    admin.from('briefs').select('title, caption, hashtags, search_phrase, created_by').eq('id', a.brief_id).eq('company_id', companyId).maybeSingle(),
    libraryId ? admin.from('library_briefs').select('id, kind, type, title, notes, caption, tags, clips, g, from_id').eq('id', libraryId).eq('company_id', companyId).maybeSingle() : Promise.resolve({ data: null }),
    libraryId ? admin.from('post_variants').select('clips, long_text').eq('library_brief_id', libraryId).eq('creator_id', a.creator_id).maybeSingle() : Promise.resolve({ data: null }),
    admin.from('creator_projects').select('document').eq('assignment_id', a.id).eq('company_id', companyId).maybeSingle(),
    admin.from('companies').select('name, settings').eq('id', companyId).maybeSingle(),
    admin.from('brand_profiles').select('hashtag_bank').eq('company_id', companyId).maybeSingle(),
    loadCompanySnapshot(admin, companyId).catch(() => null),
    admin.from('assignments').select('id, caption').eq('company_id', companyId).neq('id', a.id).not('caption', 'is', null).order('created_at', { ascending: false }).limit(TAKEN_LIMIT),
    admin.from('post_captions').select('caption, assignment_id').eq('company_id', companyId).eq('brief_key', briefKey(a)).order('created_at', { ascending: false }).limit(GIVEN_LIMIT),
  ]);
  // A post still gets a caption if the history cannot be read; the company's recent captions still guard it.
  if (givenRes.error) console.error('post-caption: history not read', givenRes.error.message);
  const givenRows = list(givenRes.data).filter(isRec);
  // Every caption ever written for this brief, this post's earlier ones too: none is ever given again.
  const given = givenRows.map((r) => str(r.caption)).filter(Boolean);
  const recent = list(takenRes.data).map((r) => (isRec(r) ? str(r.caption) : ''));
  // What other posts carry or were given: a caption already on this post is checked against these only.
  const elsewhere = givenRows.filter((r) => str(r.assignment_id) !== str(a.id)).map((r) => str(r.caption));
  const brief = (briefRes.data ?? {}) as Rec;
  const lib = (libRes.data ?? null) as Rec | null;
  const variant = (variantRes.data ?? null) as Rec | null;
  const doc = (projectRes.data as Rec | null)?.document;
  const company = (companyRes.data ?? {}) as Rec;
  const settings = isRec(company.settings) ? company.settings : {};
  const productName = str(settings.product_name) || str(company.name);

  // An outline carries no clips of its own; the guided post it was saved with says what the idea is.
  let parent: Rec | null = null;
  if (lib && str(lib.from_id)) {
    const { data } = await admin.from('library_briefs').select('title, notes, caption, tags, clips, g').eq('id', lib.from_id).eq('company_id', companyId).maybeSingle();
    parent = (data ?? null) as Rec | null;
  }

  // What this creator's post says: their saved edit first, then their own version of the brief, then the brief.
  const mine = clipTexts(variant?.clips);
  const master = clipTexts(lib?.clips);
  const outline = lib ? str(lib.kind) === 'Outline' : false;
  const saved = documentTexts(doc);
  const onScreen = hints.onScreen.length ? hints.onScreen : saved.length ? saved : str(variant?.long_text) ? [str(variant?.long_text)] : mine.onScreen.length ? mine.onScreen : outline ? [] : master.onScreen;
  const said = hints.said || documentWords(doc) || (outline ? '' : mine.said || master.said);

  const g = isRec(lib?.g) ? (lib!.g as Rec) : isRec(parent?.g) ? (parent!.g as Rec) : {};
  const masterCaption = str(brief.caption) || str(lib?.caption) || str(parent?.caption);
  const title = str(brief.title);
  const allowedTags = [
    ...list((profileRes.data as Rec | null)?.hashtag_bank),
    ...list(brief.hashtags),
    ...list(lib?.tags),
    ...list(parent?.tags),
    ...extractHashtags(masterCaption),
  ].filter((t): t is string => typeof t === 'string');

  const m: CaptionMaterial = {
    productName,
    sells: snapshot?.sells?.text ?? '',
    audience: snapshot?.audience?.text ?? '',
    // "New post" is the placeholder a creator's own post starts with: it says nothing about the post.
    title: /^new post$/i.test(title) ? '' : title || str(lib?.title),
    notes: str(lib?.notes) || str(g.outlineNote) || str(g.angle) || str(parent?.notes),
    onScreen,
    said,
    master: captionBody(masterCaption),
    phrase: str(brief.search_phrase),
    // The brief's own captions first: the model sees the first 40 and those are the ones a new caption is most like.
    taken: [...new Set([masterCaption, ...given, ...recent].filter(Boolean))],
  };
  return { m, allowedTags, masterCaption, others: [...new Set([masterCaption, ...elsewhere, ...recent].filter(Boolean))] };
}

/** Writes the caption down for the brief. False when the same words were given meanwhile (the unique key). */
async function recordCaption(admin: Admin, a: Rec, caption: string): Promise<boolean> {
  const { error } = await admin.from('post_captions').insert({
    company_id: a.company_id,
    brief_key: briefKey(a),
    assignment_id: a.id,
    creator_id: a.creator_id ?? null,
    caption,
    norm: captionKey(caption),
  });
  if (!error) return true;
  if (error.code === '23505') return false;
  console.error('post-caption: caption not recorded', error.message);
  return true;
}

Deno.serve(async (req) => {
  const pre = handleCors(req);
  if (pre) return pre;
  const admin = adminClient();
  const caller = await authenticate(req, admin);
  if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);
  const body = ((await req.json().catch(() => null)) ?? {}) as Rec;
  const assignmentId = str(body.assignment_id).slice(0, 80);
  if (!assignmentId) return jsonResponse({ error: 'assignment_id is required' }, 400);

  const { data: row } = await admin.from('assignments').select('id, company_id, creator_id, brief_id, library_brief_id, caption, status').eq('id', assignmentId).maybeSingle();
  if (!row) return jsonResponse({ error: 'not found' }, 404);
  const a = row as Rec;
  const companyId = a.company_id as string;
  const own = caller.kind === 'user' && caller.userId === a.creator_id;
  const manager = caller.kind === 'cron' || (caller.kind === 'user' && (await isManagerOf(admin, caller.userId, companyId, caller.platformAdmin)));
  if (!own && !manager) return jsonResponse({ error: 'not found' }, 404);

  const current = str(a.caption);
  const again = body.again === true;
  const check = body.check === true;
  const must = body.must === true && caller.kind === 'cron';
  if (again && !manager && !OPEN.includes(str(a.status))) return jsonResponse({ error: 'This post is already approved' }, 409);
  if (current && !again && !check) return jsonResponse({ caption: current });

  try {
    aiCompany(companyId);
    const hints = {
      said: str(body.said).slice(0, 2000),
      onScreen: list(body.on_screen).filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 20).map((t) => t.slice(0, 400)),
    };
    const { m, allowedTags, masterCaption, others } = await material(admin, a, hints);
    // A caption nobody else has stays as it is: the creator or the manager wrote or approved it.
    if (current && check && !again && !captionClashes(current, others, m.phrase)) return jsonResponse({ caption: current });
    if (current && !m.taken.includes(current)) m.taken.unshift(current);

    // The first caption's tag seed is already known. Find missing tags while the caption is being written.
    const firstTags = again || check ? null : pickHashtags(allowedTags, `${assignmentId}:`, masterCaption);
    let suggestions: string[] | null = null;
    // Written, then recorded under the brief. Words another creator was given in the same moment are written again.
    let words: string | null = null;
    for (let i = 0; i < WRITE_TRIES && !words; i += 1) {
      // The retry gets one model call, so the whole ask stays inside the app's 70 s wait.
      const [out, tags] = await Promise.all([
        writeCaption(m, { companyId, rounds: i === 0 ? 3 : 1 }),
        i === 0 && firstTags && firstTags.length < TAG_COUNT ? suggestTags(m, { companyId }) : null,
      ]);
      if (tags) suggestions = tags;
      if (!out.body) {
        console.error('post-caption: nothing passed', assignmentId, out.rejected.map((r) => r.why));
        break;
      }
      if (captionRepeats(out.body, m.taken) || !(await recordCaption(admin, a, out.body))) {
        m.taken.unshift(out.body);
        continue;
      }
      words = out.body;
    }
    if (!words && must) {
      const plain = plainCaption(m, assignmentId);
      if (plain && (await recordCaption(admin, a, plain))) words = plain;
    }
    if (!words) return jsonResponse({ error: 'No caption could be written. Try again.' }, 502);
    // A new seed each time, so asking again also changes the tags.
    let tags = firstTags ?? pickHashtags(allowedTags, `${assignmentId}:${words}`, masterCaption);
    // Every post carries five: what the company's own list does not give is picked for this post.
    if (tags.length < TAG_COUNT) tags = fillHashtags(tags, suggestions ?? await suggestTags(m, { companyId }), m.productName);
    const caption = joinCaption(words, tags);
    let update = admin.from('assignments').update({ caption }).eq('id', assignmentId).eq('company_id', companyId);
    // Only replace what was on the post when generation began. A creator may already have typed over it.
    update = a.caption == null ? update.is('caption', null) : update.eq('caption', a.caption as string);
    const { data: saved, error } = await update.select('caption');
    if (error) throw new Error(error.message);
    if (!saved?.length) {
      const { data: now } = await admin.from('assignments').select('caption').eq('id', assignmentId).maybeSingle();
      return jsonResponse({ caption: str((now as Rec | null)?.caption) || caption });
    }
    return jsonResponse({ caption });
  } catch (e) {
    if (e instanceof LlmSpendCapError) return jsonResponse({ error: e.message, code: 'ai_cap' }, 402);
    console.error('post-caption error:', assignmentId, e);
    return jsonResponse({ error: e instanceof Error ? e.message : 'post-caption failed' }, 500);
  }
});
