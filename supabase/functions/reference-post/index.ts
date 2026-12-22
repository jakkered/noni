// Add link, start to finish on the server: a manager pastes a TikTok or
// Instagram post and can leave. The post is read, the new post is written,
// and a push says it is ready. Campaign managers.
//
//   POST { url, note?, auto? }  starts a run, answers { id } at once (auto: nobody waits on it, no push)
//   POST { id }             where the run stands:
//                             { status: 'reading', phase }
//                             { status: 'writing', brief_type, analysis }
//                             { status: 'ready', brief_type, analysis, result }   result is what brief-fill answers
//                             { status: 'failed', error }
//   POST { list: true }     the caller's runs for this company, newest first
//   POST { dismiss: id }    forgets a run (saved, or left)
//
// A company's reference videos are made into guided posts with nobody asking
// (owner 2026-12-09). That part never waits on a phone: the scheduler calls
// { step: 'sweep' } every few minutes, which starts a quiet run (`auto`) for
// each reference video with no post yet, tries a failed one again, and the
// write step saves the finished post into the library itself.
//
// The read and the write each run in their own invocation, so neither is cut
// off by the other's share of the wall clock: when the read ends, this
// function calls itself (cron secret) with { id, step: 'write' }.

import { adminClient, authenticate, handleCors, jsonResponse } from '../_shared/wp8.ts';
import { aiCompany } from '../_shared/ai/spend.ts';
import { recipientsForProfiles, sendPush } from '../_shared/push.ts';
import { managerLink } from '../_shared/deep-link.ts';
import { socialHost } from '../_shared/scrapeSocial.ts';
import { ADAPT_PASS } from '../_shared/ai/referenceCopy.ts';
import { writeBrief } from '../_shared/ai/briefEngine.ts';
import type { ReferenceAnalysis } from '../_shared/ai/contracts.ts';
import { analyzeReference, briefTypeOf, getAnalysisState, markAnalysisPending, REASON_QUOTA, REASON_SCRAPER_DOWN, REFERENCE_ANALYSIS_VERSION, STALE_RUN_MS } from '../_shared/ai/reference.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

type Admin = ReturnType<typeof adminClient>;
type Status = 'reading' | 'writing' | 'ready' | 'failed';
type Row = {
  id: string;
  company_id: string;
  created_by: string;
  url: string;
  note: string;
  auto: boolean;
  status: Status;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};
type Body = { url?: string; note?: string; auto?: boolean; id?: string; list?: boolean; dismiss?: string; step?: string; company_id?: string; created_by?: string };

const COLUMNS = 'id, company_id, created_by, url, note, auto, status, result, error, created_at, updated_at';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const READ_FAILED = "Couldn't read that post. Try again.";
const WRITE_FAILED = "Couldn't write that post. Try again.";
/** A write still marked running after this long was cut off. */
const STALE_WRITE_MS = 6 * 60 * 1000;

const now = () => new Date().toISOString();

async function patch(admin: Admin, id: string, values: Record<string, unknown>, from?: Status): Promise<boolean> {
  let q = admin.from('reference_posts').update({ ...values, updated_at: now() }).eq('id', id);
  if (from) q = q.eq('status', from);
  const { data, error } = await q.select('id');
  if (error) console.error('reference-post update failed:', error.message);
  return (data ?? []).length > 0;
}

/** Starts the write in an invocation of its own. */
async function kickWrite(id: string): Promise<void> {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/reference-post`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cron-secret': Deno.env.get('CRON_SECRET') ?? '', apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ id, step: 'write' }),
  });
  if (!res.ok) throw new Error(`write step refused: ${res.status}`);
  await res.body?.cancel();
}

/** What the app shows about the post that was read. */
function seen(analysis: ReferenceAnalysis): Record<string, unknown> {
  const a = analysis as ReferenceAnalysis & { slides?: unknown[] };
  return {
    brief_type: briefTypeOf(analysis),
    analysis: { platform: a.platform, media: a.media, author: a.author, duration_ms: a.duration_ms, slides: Array.isArray(a.slides) ? a.slides.length : 0, metrics: { views: a.metrics?.views ?? null } },
  };
}

/**
 * Moves a run on from where the read left it and answers where it stands.
 * Safe to call from anywhere, any number of times: the step from reading to
 * writing is claimed in one update, so the write starts once.
 */
async function advance(admin: Admin, row: Row): Promise<Record<string, unknown>> {
  const base = { id: row.id, url: row.url, note: row.note };
  const failed = (error: string) => ({
    ...base, status: 'failed', error,
    can_use_caption: !row.auto && socialHost(row.url) === 'instagram' && (error === REASON_QUOTA || error === REASON_SCRAPER_DOWN),
  });
  if (row.status === 'failed') return failed(row.error ?? READ_FAILED);

  const state = await getAnalysisState(admin, row.company_id, row.url, REFERENCE_ANALYSIS_VERSION);
  const read = state.status === 'done' ? seen(state.analysis) : {};

  if (row.status === 'ready') return { ...base, ...read, status: 'ready', result: row.result };

  if (row.status === 'writing') {
    if (Date.now() - Date.parse(row.updated_at) > STALE_WRITE_MS) {
      await patch(admin, row.id, { status: 'failed', error: WRITE_FAILED }, 'writing');
      return { ...base, status: 'failed', error: WRITE_FAILED };
    }
    return { ...base, ...read, status: 'writing' };
  }

  // reading
  if (state.status === 'done') {
    if (await patch(admin, row.id, { status: 'writing' }, 'reading')) {
      await kickWrite(row.id).catch(async (e) => {
        console.error('reference-post write start failed:', e instanceof Error ? e.message : e);
        await patch(admin, row.id, { status: 'failed', error: WRITE_FAILED }, 'writing');
      });
    }
    return { ...base, ...read, status: 'writing' };
  }
  if (state.status === 'failed') {
    await patch(admin, row.id, { status: 'failed', error: state.reason }, 'reading');
    return failed(state.reason);
  }
  const startedAt = state.status === 'pending' && state.started_at ? Date.parse(state.started_at) : Date.parse(row.created_at);
  if (Date.now() - startedAt > STALE_RUN_MS) {
    await patch(admin, row.id, { status: 'failed', error: READ_FAILED }, 'reading');
    return { ...base, status: 'failed', error: READ_FAILED };
  }
  return { ...base, status: 'reading', phase: state.status === 'pending' ? state.phase : 'reading' };
}

/** Every run waiting on this post moves on. */
async function advanceWaiting(admin: Admin, companyId: string, url: string): Promise<void> {
  const { data } = await admin.from('reference_posts').select(COLUMNS).eq('company_id', companyId).eq('url', url).eq('status', 'reading');
  for (const row of (data ?? []) as Row[]) {
    await advance(admin, row).catch((e) => console.error('reference-post advance failed:', e instanceof Error ? e.message : e));
  }
}

/** Waits on a read someone else started (the web, a second run of the same link). */
async function waitForRead(admin: Admin, companyId: string, url: string): Promise<void> {
  const until = Date.now() + 4 * 60 * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 3000));
    const state = await getAnalysisState(admin, companyId, url, REFERENCE_ANALYSIS_VERSION);
    if (state.status !== 'pending') return;
  }
}

/** A video's address without scheme, www, query or trailing slash: two copies of one link compare equal (lib/inspiration.ts). */
function videoKey(url: string | null | undefined): string {
  return (url ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
}

let seq = 0;
/** An id in the shape the app gives its briefs, clips and texts (lib/brief-library.ts). */
function uid(): string {
  seq += 1;
  return `${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

type PlanClipOut = { say?: string; onScreen?: string; cta?: boolean; shot?: string; media?: { src?: string; poster?: string | null; kind?: string; label?: string; dur?: number } | null };

/** Calls another function of this project the way the scheduler does. Never throws. */
async function kick(name: string, body: Record<string, unknown>): Promise<void> {
  try {
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-cron-secret': Deno.env.get('CRON_SECRET') ?? '', apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    await res.body?.cancel();
  } catch {
    // The call was sent or it was not; the next sweep, or the app, asks again.
  }
}

/**
 * The written post, saved to the company's library the way the app saves one
 * (lib/brief-import.ts importSaveInput, lib/brief-library-api.ts saveBrief):
 * the guided post, and its outline twin unless it is a text post. Nothing is
 * saved when the library already holds a post made from this video.
 */
async function saveToLibrary(admin: Admin, row: Row, result: Record<string, unknown>, views: number | null): Promise<void> {
  const { data: have } = await admin.from('library_briefs').select('link').eq('company_id', row.company_id).not('link', 'is', null);
  if ((have ?? []).some((b) => videoKey((b as { link: string | null }).link) === videoKey(row.url))) {
    await admin.from('reference_posts').delete().eq('id', row.id);
    return;
  }

  const type = typeof result.type === 'string' ? result.type : 'Talking Head';
  const title = (typeof result.title === 'string' ? result.title : '').trim() || 'Post from link';
  const phrase = (typeof result.phrase === 'string' ? result.phrase : '').trim();
  const raw = (Array.isArray(result.clips) ? result.clips : []) as PlanClipOut[];
  const id = uid();
  const stamp = new Date().toISOString();
  const base = { company_id: row.company_id, type, title, link: row.url, created_by: row.created_by, tags: [], caption: null, updated_at: stamp };

  if (type === 'Long Text') {
    const onScreen = (raw[0]?.onScreen ?? '').trim();
    if (!onScreen) throw new Error('empty text post');
    const notes = 'Film 6 seconds of anything.';
    const { error } = await admin.from('library_briefs').insert({
      ...base, id, kind: 'Guided', notes,
      lt: { title, onScreen, notes, doc: null, linkNotes: row.note },
      clips: [{ id: uid(), text: notes, cta: false, green: true, gs: null, onScreen, doc: null }],
    });
    if (error) throw new Error(`library save failed: ${error.message}`);
    await admin.from('reference_posts').delete().eq('id', row.id);
    await kick('long-text-variants', { brief_id: id, company_id: row.company_id });
    return;
  }

  const slides = type === 'Slideshow';
  const clips = raw
    .map((c) => {
      const onScreen = (c.onScreen ?? '').trim();
      const shot = (c.shot ?? '').trim();
      const clipId = uid();
      return {
        id: clipId,
        text: slides ? '' : (c.say ?? '').trim(),
        cta: !!c.cta,
        green: true,
        gs: null,
        onScreen,
        // A company screenshot or recording on the clip: its text up top, the picture placed below it (lib/brief-ai.ts mediaDoc).
        // Else a slideshow's closing slide carries its text lower and smaller, as the app lays it out.
        doc: c.media?.src
          ? {
              texts: onScreen ? [{ id: uid(), text: onScreen, x: 50, y: 17, w: 60, size: 26, font: 0, color: '#FFFFFF', align: 'center', style: 'outline', spans: [] }] : [],
              overlays: [{ id: uid(), src: c.media.src, label: c.media.label ?? '', x: 50, y: 56, w: 62, kind: c.media.kind === 'video' ? 'video' : 'image', poster: c.media.poster ?? null, dur: c.media.dur ?? 0 }],
            }
          : slides && c.cta ? { texts: [{ id: uid(), text: onScreen, x: 50, y: 22, w: 60, size: 20, font: 0, color: '#FFFFFF', align: 'center', style: 'outline', spans: [] }], overlays: [] } : null,
        ...(shot ? { shot } : {}),
      };
    })
    .filter((c) => c.text || c.onScreen);
  if (!clips.length) throw new Error('empty plan');
  const audio = { mode: null, track: null };
  const outlineNote = (typeof result.outline_note === 'string' ? result.outline_note : '').trim();
  const g = {
    title, link: row.url, linkNotes: row.note ?? '', phrase, notes: '', fullGreen: true, gs: null, caption: '', tags: [], clips, audio,
    angle: typeof result.angle === 'string' ? result.angle : '', outlineNote,
    ...(views && views > 0 ? { refViews: views } : {}),
    // How Noni's review scored the script, and what it left open: the manager's to see.
    ...(typeof result.quality === 'number' ? { quality: result.quality } : {}),
    ...(Array.isArray(result.warnings) && result.warnings.length ? { reviewNotes: result.warnings } : {}),
  };
  const notes = [`Search: ${phrase || title}`, ...clips.map((c, i) => `${i === 0 ? 'Hook' : `Clip ${i}`}: ${c.text}`)].join('\n');
  const green = type === 'Greenscreen';
  const { error } = await admin.from('library_briefs').insert([
    { ...base, id, kind: 'Guided', notes, g, audio, clips: clips.map((c) => ({ ...c, green, gs: null })) },
    // The outline twin: one plain line saying what video to make, a moment older so the guided post lists first.
    { ...base, id: `${id}-o`, kind: 'Outline', from_id: id, notes: outlineNote || `Video on ${title.charAt(0).toLowerCase()}${title.slice(1)}`, updated_at: new Date(Date.now() - 1).toISOString() },
  ]);
  if (error) throw new Error(`library save failed: ${error.message}`);
  // The run is done the moment the post is in the library, before anything slower is asked for.
  await admin.from('reference_posts').delete().eq('id', row.id);
  // What the app asks for after a save: the caption, and each creator's own wording.
  await Promise.all([kick('brief-caption', { library_brief_id: id }), kick('clip-variants', { brief_id: id, company_id: row.company_id })]);
}

async function write(admin: Admin, row: Row): Promise<void> {
  let result: Record<string, unknown> | null = null;
  let failure = WRITE_FAILED;
  const deadline = Date.now() + 270_000;
  // A write that drops is tried once more within the same worker budget.
  for (let attempt = 0; attempt < 2 && !result; attempt += 1) {
    const copyBudgetMs = deadline - Date.now();
    if (copyBudgetMs < 45_000) break;
    try {
      const out = await writeBrief(admin, { companyId: row.company_id, mode: 'guided', type: 'auto', copy: true, copyBudgetMs, link: row.url, linkNotes: row.note.slice(0, 1000), userId: row.created_by });
      if ('titles' in out) throw new Error('no post written');
      result = {
        title: out.title,
        phrase: out.phrase,
        clips: out.clips,
        caption: out.caption,
        tags: out.tags,
        outline_note: out.outline_note ?? '',
        angle: out.angle,
        hooks: out.hooks,
        kill_reason: null,
        questions: [],
        reference_note: out.reference_note ?? null,
        warnings: out.warnings ?? [],
        quality: out.quality ?? null,
        type: out.type ?? 'Talking Head',
      };
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      console.error('reference-post write failed:', message);
      if (/could not be read|could not be opened|^The script left out /i.test(message)) {
        failure = message;
        break;
      }
    }
  }
  if (!result) {
    await patch(admin, row.id, { status: 'failed', error: failure }, 'writing');
    return;
  }
  // A reference video made into a post on its own: saved here, and the run is done with. Nobody is told.
  if (row.auto) {
    // Nobody reads these before creators do, so only a script the review passed is published. One that
    // did not is a failed run: the sweep makes it again, and after its tries the reference stays without a post.
    if (typeof result.quality !== 'number' || result.quality < ADAPT_PASS) {
      console.warn(`reference-post: ${row.url} scored ${result.quality}, not published`);
      await patch(admin, row.id, { status: 'failed', error: typeof result.quality === 'number' ? `Scored ${result.quality} of 100 in review` : 'Review unavailable.' }, 'writing');
      return;
    }
    try {
      const state = await getAnalysisState(admin, row.company_id, row.url, REFERENCE_ANALYSIS_VERSION);
      await saveToLibrary(admin, row, result, state.status === 'done' ? state.analysis.metrics?.views ?? null : null);
    } catch (e) {
      console.error('reference-post auto save failed:', e instanceof Error ? e.message : e);
      await patch(admin, row.id, { status: 'failed', error: WRITE_FAILED }, 'writing');
    }
    return;
  }
  if (!(await patch(admin, row.id, { status: 'ready', result, error: null }, 'writing'))) return;
  try {
    const title = typeof result.title === 'string' ? result.title.trim() : '';
    await sendPush(admin, await recipientsForProfiles(admin, [row.created_by]), {
      title: 'Your post is ready!',
      body: title || 'Your post is ready!',
      data: { event: 'link_post_ready', company_id: row.company_id, deep_link: managerLink(row.company_id, 'link-post', row.id), reference_post_id: row.id },
    });
  } catch (e) {
    console.error('reference-post push failed:', e instanceof Error ? e.message : e);
  }
}

/** Starts a run for a link: the row, then the read in the background (or the wait on a read already going). */
async function start(admin: Admin, args: { companyId: string; userId: string; url: string; note: string; auto: boolean }): Promise<Row> {
  const { companyId, url } = args;
  let note = args.note;
  if (args.auto) {
    // The app and the scheduler race to start a job. Both use the saved instruction,
    // including a deliberately empty one. Older campaigns keep the run's own note.
    const { data, error } = await admin.from('listing_reference_notes')
      .select('note, marketplace_listings!inner(company_id)')
      .eq('marketplace_listings.company_id', companyId).eq('url', url)
      .order('updated_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    note = data?.note ?? note;
  }
  const state = await getAnalysisState(admin, companyId, url, REFERENCE_ANALYSIS_VERSION);
  const running = state.status === 'pending' && Date.now() - (state.started_at ? Date.parse(state.started_at) : 0) < STALE_RUN_MS;
  // A post never read, or one whose last read failed, is read now.
  if (state.status !== 'done' && !running) await markAnalysisPending(admin, companyId, url);

  const { data: made, error } = await admin.from('reference_posts').insert({ company_id: companyId, created_by: args.userId, url, note, auto: args.auto }).select(COLUMNS).single();
  if (error || !made) throw new Error(error?.message ?? 'no row');
  const row = made as Row;

  if (state.status === 'done') {
    await advance(admin, row);
  } else {
    EdgeRuntime.waitUntil(
      (running ? waitForRead(admin, companyId, url) : analyzeReference(admin, { companyId, url, force: true }).then(() => undefined))
        // The reason a read failed is stored on its row; advance carries it to the run.
        .catch(() => undefined)
        .then(() => advanceWaiting(admin, companyId, url)),
    );
  }
  return row;
}

const providerFailure = (error: string | null) => error === REASON_QUOTA || error === REASON_SCRAPER_DOWN;
/** A reference is tried this many times when the video itself is the trouble; a scraper that is down does not count. */
const AUTO_TRIES = 3;
const AUTO_RETRY_MS = 5 * 60_000;
const AUTO_DOWN_RETRY_MS = 10 * 60_000;
/** Runs started in one sweep. Two, not all of them: five rewrites at once ran one worker out of CPU time and it was killed mid-write. */
const SWEEP_STARTS = 2;

/**
 * Every company's reference videos (the links pinned on its campaign) that have no post in the library yet: a run is
 * started for each, a run cut off is moved on, a failed one is tried again. Each start is its own invocation.
 */
async function sweep(admin: Admin): Promise<Record<string, number>> {
  const { data: listings } = await admin.from('marketplace_listings').select('company_id, post_formats').not('post_formats', 'is', null);
  let started = 0;
  let moved = 0;
  for (const l of (listings ?? []) as { company_id: string; post_formats: string[] | null }[]) {
    const links = (l.post_formats ?? []).filter((f) => /^https:\/\//i.test(f ?? '')).slice(0, 5);
    if (!links.length) continue;
    const [{ data: briefs }, { data: runs }, { data: managers }] = await Promise.all([
      admin.from('library_briefs').select('link').eq('company_id', l.company_id).not('link', 'is', null),
      admin.from('reference_posts').select(COLUMNS).eq('company_id', l.company_id).eq('auto', true).order('created_at', { ascending: false }).limit(60),
      admin.from('company_members').select('profile_id, role, created_at').eq('company_id', l.company_id).is('removed_at', null).in('role', ['campaign_manager', 'company_admin']).order('created_at', { ascending: true }).limit(5),
    ]);
    const owner = ((managers ?? []) as { profile_id: string; role: string }[]).sort((a, b) => Number(b.role === 'campaign_manager') - Number(a.role === 'campaign_manager'))[0]?.profile_id;
    if (!owner) continue;
    for (const link of links) {
      if ((briefs ?? []).some((b) => videoKey((b as { link: string | null }).link) === videoKey(link))) continue;
      const mine = ((runs ?? []) as Row[]).filter((r) => videoKey(r.url) === videoKey(link));
      const last = mine[0];
      if (last && (last.status === 'reading' || last.status === 'writing' || last.status === 'ready')) {
        // Moves a finished read on to its write, and marks a run that died as failed.
        await advance(admin, last).catch(() => undefined);
        moved += 1;
        continue;
      }
      if (last) {
        const down = providerFailure(last.error);
        const real = mine.filter((r) => r.status === 'failed' && !providerFailure(r.error)).length;
        const waited = Date.now() - Date.parse(last.updated_at) > (last.error === REASON_QUOTA ? 6 * 60 * 60_000 : down ? AUTO_DOWN_RETRY_MS : AUTO_RETRY_MS);
        if (!waited || (!down && real >= AUTO_TRIES)) continue;
      }
      if (started >= SWEEP_STARTS) continue;
      started += 1;
      await kick('reference-post', { step: 'start', company_id: l.company_id, created_by: last?.created_by ?? owner, url: link, note: last?.note ?? '' });
    }
  }
  return { started, moved };
}

Deno.serve(async (req) => {
  const preflight = handleCors(req);
  if (preflight) return preflight;
  const admin = adminClient();
  const caller = await authenticate(req, admin);
  if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);
  const body = ((await req.json().catch(() => null)) ?? {}) as Body;

  // The write step, called by this function on itself.
  if (caller.kind === 'cron') {
    // The scheduler: every reference video without a post yet.
    if (body.step === 'sweep') return jsonResponse(await sweep(admin));
    // One quiet run, started by the sweep in an invocation of its own.
    if (body.step === 'start') {
      const url = body.url?.trim();
      if (!url || socialHost(url) === null || !body.company_id || !UUID.test(body.company_id) || !body.created_by || !UUID.test(body.created_by)) return jsonResponse({ error: 'bad request' }, 400);
      aiCompany(body.company_id);
      const row = await start(admin, { companyId: body.company_id, userId: body.created_by, url, note: (body.note ?? '').slice(0, 1000), auto: true });
      return jsonResponse({ id: row.id }, 202);
    }
    if (body.step !== 'write' || !body.id || !UUID.test(body.id)) return jsonResponse({ error: 'bad request' }, 400);
    const { data } = await admin.from('reference_posts').select(COLUMNS).eq('id', body.id).maybeSingle();
    const row = data as Row | null;
    if (!row || row.status !== 'writing') return jsonResponse({ error: 'not waiting on a write' }, 409);
    aiCompany(row.company_id);
    EdgeRuntime.waitUntil(
      write(admin, row).catch(async (e) => {
        console.error('reference-post write crashed:', e instanceof Error ? e.message : e);
        await patch(admin, row.id, { status: 'failed', error: WRITE_FAILED }, 'writing');
      }),
    );
    return jsonResponse({ status: 'writing' }, 202);
  }

  if (caller.role !== 'campaign_manager') return jsonResponse({ error: 'forbidden' }, 403);
  if (!caller.companyId) return jsonResponse({ error: 'no active company' }, 400);
  const companyId = caller.companyId;
  aiCompany(companyId);
  const mine = () => admin.from('reference_posts').select(COLUMNS).eq('company_id', companyId).eq('created_by', caller.userId);

  try {
    if (body.list) {
      const { data, error } = await mine().order('created_at', { ascending: false }).limit(20);
      if (error) throw new Error(error.message);
      const posts = [];
      for (const row of (data ?? []) as Row[]) {
        const at = await advance(admin, row);
        const result = at.result as { title?: unknown } | undefined;
        posts.push({ id: row.id, url: row.url, auto: row.auto, error: at.status === 'failed' ? (at.error ?? null) : null, status: at.status, title: typeof result?.title === 'string' ? result.title : null });
      }
      return jsonResponse({ posts });
    }

    if (body.dismiss) {
      if (!UUID.test(body.dismiss)) return jsonResponse({ error: 'bad request' }, 400);
      await admin.from('reference_posts').delete().eq('id', body.dismiss).eq('company_id', companyId).eq('created_by', caller.userId);
      return jsonResponse({ ok: true });
    }

    if (body.id) {
      if (!UUID.test(body.id)) return jsonResponse({ error: 'bad request' }, 400);
      const { data, error } = await mine().eq('id', body.id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return jsonResponse({ status: 'failed', error: READ_FAILED });
      return jsonResponse(await advance(admin, data as Row));
    }

    const url = body.url?.trim();
    if (!url || socialHost(url) === null) return jsonResponse({ error: 'Paste a TikTok or Instagram link.' }, 400);
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';

    const row = await start(admin, { companyId, userId: caller.userId, url, note, auto: body.auto === true });
    return jsonResponse({ id: row.id }, 202);
  } catch (e) {
    console.error('reference-post failed:', e instanceof Error ? e.message : e);
    return jsonResponse({ error: 'Something went wrong. Try again.' }, 500);
  }
});
