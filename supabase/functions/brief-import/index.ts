// Upload a brief, get a batch of posts. The Briefs tab's "Upload brief" flow.
// The brief is read first, the manager sees what was understood and can
// correct it, then the posts are pitched and each one is written and held to
// the brief's rules.
//
// POST { action: 'plan', files?: [{ path, name?, mime? }], links?: string[], review?: true }
//   Answers as server sent events, so the page shows each step as it happens:
//     sources        { read: [{ name, kind }], skipped: [{ name, reason }] }
//     reading        { done, of }          a long brief is read in parts
//     understanding  { import_id, understanding }   what the brief says: product, rules word
//                    for word, facts, the posts it holds, what is missing
//     ready          { import_id }         stored; posts can be written from now on
//     post           { index, title, type, origin, angle, hook, ... }  one per post, as found
//     result         { import_id, count, skipped, understanding, review }
//     error          { message }           a sentence the manager can act on
//   With review, it stops after `understanding` and waits for 'pitch'.
//   The brief decides how many posts there are: the number it asks for, the
//   posts it holds, or one per truly different idea. Nobody picks a number.
// POST { action: 'pitch', import_id, understanding?, more? }
//   Pitches the posts (events: post, result). `understanding` is what the
//   manager corrected on the review page. With `more`, adds a batch that
//   repeats nothing already pitched; it may add none.
// POST { action: 'write', import_id, post }
//   Writes one pitched post (`post` is a post event, sent back as it came) and
//   checks it against the rules; a post that breaks one is rewritten. Answers
//   the same body as brief-fill's guided mode plus
//   check { rounds, fixed, flags: [{ kind: 'rule' | 'fact', rule?, message }] }.
// POST { action: 'done', import_id }
//   The manager saved or left: the uploaded files are removed.
//
// The website calls 'write' for every post at once and shows each as it lands,
// so no single request has to outlive the edge runtime's limit.
//
// The app runs the whole thing here instead, so the manager can leave:
// POST { action: 'plan', background: true, review?: true, files?, links? }
//   Answers { import_id } at once. With review the run stops at 'understood'
//   until 'confirm'. Then the posts are pitched, each is written in an
//   invocation of its own (this function calls itself with the cron secret),
//   and a push says when they are all ready.
// POST { action: 'confirm', import_id, understanding? }   the manager is happy with what was read
// POST { action: 'more', import_id }                       another batch for a finished run
// POST { action: 'status', import_id }
//   { status: 'reading' | 'understood' | 'pitching' | 'listed' | 'ready' | 'failed', reason,
//     skipped, understanding,
//     posts: [{ index, ...post, status: 'queued' | 'writing' | 'done' | 'failed', result }] }
// POST { action: 'rewrite', import_id, index }   writes one post again
// POST { action: 'list' }   the caller's runs that are not done with

import { addSource } from '../_shared/ai/brain.ts';
import { AI_CAP_MESSAGE, aiCompany, isAiCapError } from '../_shared/ai/spend.ts';
import { type ImportPlan, type ImportPost, type ImportResult, ImportUnreadableError, pitchPosts, planUnderstanding, readBrief, tidyPost, tidyUnderstanding, type Understanding, writeImport } from '../_shared/ai/briefImport.ts';
import { DocReadError, type ImageType, type ReadDoc, readFile, readLinkAll, toBase64 } from '../_shared/ai/docText.ts';
import { managerLink } from '../_shared/deep-link.ts';
import { recipientsForProfiles, sendPush } from '../_shared/push.ts';
import { adminClient, authenticate, handleCors, jsonResponse, type SseEmit, sseResponse, streamJsonResponse, wantsSse } from '../_shared/wp8.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const BUCKET = 'brief-imports';
const MAX_SOURCES = 8;
/** Files of an import nobody finished are removed the next time the company uploads. */
const STALE_MS = 6 * 60 * 60 * 1000;

type Body = {
  action?: string;
  files?: Array<{ path?: unknown; name?: unknown; mime?: unknown }>;
  links?: unknown[];
  import_id?: unknown;
  post?: unknown;
  /** Builds from before posts were streamed name the post by its place in the stored list. */
  index?: unknown;
  /** The run goes on without the caller: answer at once, write every post here, push when ready. */
  background?: unknown;
  /** Stop once the brief is read, so the manager can correct what was understood. */
  review?: unknown;
  /** What the manager corrected. */
  understanding?: unknown;
  /** Another batch from the same brief. */
  more?: unknown;
};

/** A document as the import row keeps it, so every write can read it again. */
type StoredSource =
  // A Word file, a sheet or a text file is kept as its text; `path` is the upload it was read from, removed when the import is done.
  | { kind: 'text'; name: string; text: string; path?: string }
  | { kind: 'pdf'; name: string; path: string }
  | { kind: 'image'; name: string; path: string; mediaType: ImageType };

type Admin = ReturnType<typeof adminClient>;

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const reasonOf = (e: unknown, fallback: string): string => (e instanceof DocReadError ? e.message : fallback);

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Where each document can be read again: text in the row, files in the bucket. */
async function storeSources(admin: Admin, companyId: string, importId: string, docs: { doc: ReadDoc; path: string | null }[]): Promise<StoredSource[]> {
  return await Promise.all(docs.map(async ({ doc, path }, i): Promise<StoredSource> => {
    if (doc.kind === 'text') return { kind: 'text', name: doc.name, text: doc.text, ...(path ? { path } : {}) };
    let at = path;
    if (!at) {
      // A file that came from a link has no copy in the bucket yet.
      at = `${companyId}/${importId}-${i}`;
      const { error } = await admin.storage.from(BUCKET).upload(at, fromBase64(doc.base64), { contentType: doc.kind === 'pdf' ? 'application/pdf' : doc.mediaType, upsert: true });
      if (error) throw new Error(`could not keep ${doc.name}: ${error.message}`);
    }
    return doc.kind === 'pdf' ? { kind: 'pdf', name: doc.name, path: at } : { kind: 'image', name: doc.name, path: at, mediaType: doc.mediaType };
  }));
}

async function loadSources(admin: Admin, sources: StoredSource[]): Promise<ReadDoc[]> {
  const docs = await Promise.all(sources.map(async (s): Promise<ReadDoc | null> => {
    if (s.kind === 'text') return { kind: 'text', name: s.name, text: s.text };
    const { data, error } = await admin.storage.from(BUCKET).download(s.path);
    if (error || !data) {
      console.error('brief-import: stored file not read', s.path, error);
      return null;
    }
    const base64 = toBase64(new Uint8Array(await data.arrayBuffer()));
    return s.kind === 'pdf' ? { kind: 'pdf', name: s.name, base64 } : { kind: 'image', name: s.name, base64, mediaType: s.mediaType };
  }));
  return docs.filter((d): d is ReadDoc => !!d);
}

const pathsOf = (sources: unknown): string[] =>
  (Array.isArray(sources) ? sources : []).flatMap((s) => (s && typeof s.path === 'string' ? [s.path as string] : []));

/** Removes files left in the company's folder by imports nobody finished. Never throws. */
async function sweep(admin: Admin, companyId: string, keep: Set<string>): Promise<void> {
  try {
    const { data } = await admin.storage.from(BUCKET).list(companyId, { limit: 200 });
    const old = (data ?? [])
      .filter((f) => f.created_at && Date.now() - new Date(f.created_at).getTime() > STALE_MS)
      .map((f) => `${companyId}/${f.name}`)
      .filter((p) => !keep.has(p));
    if (old.length) await admin.storage.from(BUCKET).remove(old);
  } catch (e) {
    console.error('brief-import: sweep failed', e);
  }
}

// ---------------------------------------------------------------- a run that goes on without the caller

/** Posts of a run written at once. Each is its own invocation. */
const WRITE_PARALLEL = 10;
/** The first write reads the documents and leaves them cached; the rest start this long after it. */
const WARM_MS = 2500;
/** A step still marked running after this long was cut off. */
const STALE_MS_RUN = 6 * 60 * 1000;
const READ_FAILED = "Couldn't read that brief. Try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PostRow = { import_id: string; index: number; post: ImportPost; status: 'queued' | 'writing' | 'done' | 'failed'; result: Record<string, unknown> | null; updated_at: string };
type RunRow = { id: string; company_id: string; created_by: string | null; status: 'reading' | 'understood' | 'pitching' | 'listed' | 'ready' | 'failed' | null; error: string | null; name: string | null; skipped: unknown; plan: ImportPlan; sources: StoredSource[]; created_at: string; updated_at: string };

const stamp = () => new Date().toISOString();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function fillBody(result: ImportResult): Record<string, unknown> {
  return {
    title: result.title,
    phrase: result.phrase,
    clips: result.clips,
    caption: result.caption,
    tags: result.tags,
    outline_note: result.outline_note ?? '',
    angle: result.angle,
    hooks: result.hooks,
    kill_reason: null,
    questions: [],
    reference_note: null,
    warnings: result.warnings ?? [],
    // What the rule check did: rewrites, and anything still standing for the manager to see.
    check: result.check,
  };
}

/** The posts already pitched for a run, in order. */
function pitchedOf(plan: unknown): ImportPost[] {
  const posts = (plan as { posts?: unknown } | null)?.posts;
  return (Array.isArray(posts) ? posts : []).map((p) => tidyPost(p as Partial<ImportPost>)).filter((p): p is ImportPost => !!p);
}

async function kick(body: Record<string, unknown>): Promise<void> {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/brief-import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cron-secret': Deno.env.get('CRON_SECRET') ?? '', apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ ...body, background: true }),
  });
  if (!res.ok) throw new Error(`step refused: ${res.status}`);
  await res.body?.cancel();
}

const kickWrite = (importId: string, index: number) => kick({ action: 'write', import_id: importId, index });

/** Starts queued posts while there is room. Each is claimed in one update, so it is written once. */
async function pump(admin: Admin, importId: string, room = WRITE_PARALLEL): Promise<void> {
  const { data } = await admin.from('brief_import_posts').select('index, status').eq('import_id', importId).in('status', ['queued', 'writing']).order('index');
  const rows = (data ?? []) as { index: number; status: string }[];
  let free = room - rows.filter((r) => r.status === 'writing').length;
  for (const r of rows) {
    if (free <= 0) break;
    if (r.status !== 'queued') continue;
    const { data: got } = await admin.from('brief_import_posts').update({ status: 'writing', updated_at: stamp() }).eq('import_id', importId).eq('index', r.index).eq('status', 'queued').select('index');
    if (!got?.length) continue;
    free -= 1;
    await kickWrite(importId, r.index).catch(async (e) => {
      console.error('brief-import: write not started', e instanceof Error ? e.message : e);
      await admin.from('brief_import_posts').update({ status: 'failed', updated_at: stamp() }).eq('import_id', importId).eq('index', r.index).eq('status', 'writing');
    });
  }
}

/** Every post is listed and none is still being written: the run is ready, and its push goes out once. */
async function settle(admin: Admin, importId: string): Promise<void> {
  const { data: left } = await admin.from('brief_import_posts').select('index').eq('import_id', importId).in('status', ['queued', 'writing']).limit(1);
  if (left?.length) return;
  const { data: claimed } = await admin.from('brief_imports').update({ status: 'ready', updated_at: stamp() }).eq('id', importId).eq('status', 'listed').select('company_id, created_by, name');
  const run = claimed?.[0] as { company_id: string; created_by: string | null; name: string | null } | undefined;
  if (!run?.created_by) return;
  const { count } = await admin.from('brief_import_posts').select('index', { count: 'exact', head: true }).eq('import_id', importId).eq('status', 'done');
  if (!count) return;
  try {
    const line = count === 1 ? 'Your post is ready!' : 'Your posts are ready!';
    await sendPush(admin, await recipientsForProfiles(admin, [run.created_by]), {
      title: line,
      body: run.name ? `${count === 1 ? '1 post' : `${count} posts`} from ${run.name}` : line,
      data: { event: 'brief_import_ready', company_id: run.company_id, deep_link: managerLink(run.company_id, 'brief-import', importId), import_id: importId },
    });
  } catch (e) {
    console.error('brief-import: push failed', e instanceof Error ? e.message : e);
  }
}

/** One post of a run, written and stored. Never throws. */
async function writeStored(admin: Admin, importId: string, index: number): Promise<void> {
  const done = (values: Record<string, unknown>) => admin.from('brief_import_posts').update({ ...values, updated_at: stamp() }).eq('import_id', importId).eq('index', index).eq('status', 'writing');
  try {
    const [{ data: run }, { data: row }] = await Promise.all([
      admin.from('brief_imports').select('company_id, plan, sources').eq('id', importId).maybeSingle(),
      admin.from('brief_import_posts').select('post, status').eq('import_id', importId).eq('index', index).maybeSingle(),
    ]);
    const post = tidyPost((row as { post?: Partial<ImportPost> } | null)?.post);
    if (!run || !post || (row as { status?: string }).status !== 'writing') return;
    const docs = await loadSources(admin, (run.sources ?? []) as StoredSource[]);
    const understanding = planUnderstanding(run.plan);
    let result: Record<string, unknown> | null = null;
    // A write that drops is tried once more.
    for (let attempt = 0; attempt < 2 && !result; attempt += 1) {
      try {
        result = fillBody(await writeImport(admin, { companyId: run.company_id as string, understanding, post, docs }));
      } catch (e) {
        console.error('brief-import: post not written', index, e instanceof Error ? e.message : e);
      }
    }
    await done(result ? { status: 'done', result } : { status: 'failed' });
  } catch (e) {
    console.error('brief-import: write crashed', index, e instanceof Error ? e.message : e);
    await done({ status: 'failed' });
  }
  await pump(admin, importId).catch(() => undefined);
  await settle(admin, importId).catch(() => undefined);
}

/** Where a run stands, with anything that was cut off marked as failed and anything waiting moved on. */
async function standing(admin: Admin, run: RunRow): Promise<Record<string, unknown>> {
  let status = run.status;
  let error = run.error;
  if (status === 'reading' && Date.now() - Date.parse(run.created_at) > STALE_MS_RUN) {
    status = 'failed';
    error = READ_FAILED;
    await admin.from('brief_imports').update({ status, error, updated_at: stamp() }).eq('id', run.id).eq('status', 'reading');
  }
  // A pitch that was cut off: with posts already found the run goes on with those, with none it failed.
  if (status === 'pitching' && Date.now() - Date.parse(run.updated_at) > STALE_MS_RUN) {
    const { count } = await admin.from('brief_import_posts').select('index', { count: 'exact', head: true }).eq('import_id', run.id);
    status = count ? 'listed' : 'failed';
    error = count ? null : READ_FAILED;
    await admin.from('brief_imports').update({ status, error, updated_at: stamp() }).eq('id', run.id).eq('status', 'pitching');
  }
  const { data } = await admin.from('brief_import_posts').select('import_id, index, post, status, result, updated_at').eq('import_id', run.id).order('index');
  const rows = (data ?? []) as PostRow[];
  const cut = rows.filter((r) => r.status === 'writing' && Date.now() - Date.parse(r.updated_at) > STALE_MS_RUN);
  for (const r of cut) {
    r.status = 'failed';
    await admin.from('brief_import_posts').update({ status: 'failed', updated_at: stamp() }).eq('import_id', run.id).eq('index', r.index).eq('status', 'writing');
  }
  if (status === 'listed') {
    if (rows.some((r) => r.status === 'queued')) await pump(admin, run.id).catch(() => undefined);
    else if (!rows.some((r) => r.status === 'writing')) {
      await settle(admin, run.id).catch(() => undefined);
      status = 'ready';
    }
  }
  return {
    import_id: run.id,
    name: run.name ?? '',
    status,
    // Not `error`: the app's caller throws on a body that carries one.
    reason: error,
    skipped: Array.isArray(run.skipped) ? run.skipped : [],
    understanding: status === 'reading' ? null : planUnderstanding(run.plan),
    posts: rows.map((r) => ({ index: r.index, ...r.post, status: r.status, result: r.status === 'done' ? r.result : null })),
  };
}

const RUN_COLUMNS = 'id, company_id, created_by, status, error, name, skipped, plan, sources, created_at, updated_at';

/**
 * Pitches the posts of a run and stores them. Each post is handed to `emit`
 * the moment it is found. A run that goes on without the caller keeps every
 * post as it is found and starts writing it.
 */
async function pitchRun(
  admin: Admin,
  args: { importId: string; companyId: string; docs: ReadDoc[]; understanding: Understanding; have: ImportPost[]; background: boolean; emit: SseEmit },
): Promise<ImportPost[]> {
  const { importId, have, background, emit } = args;
  let warmed: Promise<void> | null = null;
  const keeping: Promise<unknown>[] = [];
  const keep = (post: ImportPost, index: number) => {
    keeping.push(
      (async () => {
        const { error } = await admin.from('brief_import_posts').upsert({ import_id: importId, index, post, status: 'queued', updated_at: stamp() }, { onConflict: 'import_id,index', ignoreDuplicates: true });
        if (error) return console.error('brief-import: post not kept', error.message);
        // The first write goes alone for a moment so the rest read what it cached.
        warmed ??= pump(admin, importId, 1).then(() => sleep(WARM_MS));
        await warmed;
        await pump(admin, importId);
      })().catch((e) => console.error('brief-import: post not started', e instanceof Error ? e.message : e)),
    );
  };
  const posts = await pitchPosts(admin, {
    companyId: args.companyId,
    docs: args.docs,
    understanding: args.understanding,
    have,
    onPost: (post, index) => {
      emit('post', { index, ...post });
      if (background) keep(post, index);
    },
  });
  await admin.from('brief_imports')
    .update({ plan: { understanding: args.understanding, posts: [...have, ...posts] } satisfies ImportPlan, ...(background ? { status: 'listed' } : {}), updated_at: stamp() })
    .eq('id', importId);
  if (background) {
    await Promise.all(keeping);
    await pump(admin, importId).catch(() => undefined);
    await settle(admin, importId).catch(() => undefined);
  }
  return posts;
}

/** The pitch of a run that goes on without the caller. Never throws: a run with no posts to show for it is marked failed. */
async function pitchStored(admin: Admin, importId: string, more: boolean): Promise<void> {
  try {
    const { data } = await admin.from('brief_imports').select(RUN_COLUMNS).eq('id', importId).maybeSingle();
    const run = data as RunRow | null;
    if (!run || run.status !== 'pitching') return;
    const docs = await loadSources(admin, run.sources ?? []);
    const have = more ? pitchedOf(run.plan) : [];
    await pitchRun(admin, { importId, companyId: run.company_id, docs, understanding: planUnderstanding(run.plan), have, background: true, emit: () => undefined });
  } catch (e) {
    console.error('brief-import: pitch failed', e instanceof Error ? e.message : e);
    const { count } = await admin.from('brief_import_posts').select('index', { count: 'exact', head: true }).eq('import_id', importId);
    if (count) {
      // Posts already found are kept and written.
      await admin.from('brief_imports').update({ status: 'listed', updated_at: stamp() }).eq('id', importId).eq('status', 'pitching');
      await pump(admin, importId).catch(() => undefined);
      await settle(admin, importId).catch(() => undefined);
    } else {
      await admin.from('brief_imports').update({ status: 'failed', error: e instanceof ImportUnreadableError || isAiCapError(e) ? (e as Error).message : READ_FAILED, updated_at: stamp() }).eq('id', importId).eq('status', 'pitching');
    }
  }
}

/** What the manager sent back from the review page, on top of what was read: their edits win, the read stays for anything they did not touch. */
function corrected(stored: Understanding, sent: unknown): Understanding {
  if (!sent || typeof sent !== 'object') return stored;
  const s = tidyUnderstanding(sent);
  return {
    ...stored,
    productName: s.productName || stored.productName,
    product: s.product || stored.product,
    audience: s.audience || stored.audience,
    tone: s.tone || stored.tone,
    asked: s.asked,
    open: stored.open,
    // The rules as the manager left them: one they removed is gone, one they added or reworded is law like the rest.
    rules: s.rules,
    limits: s.limits,
    gaps: s.gaps,
    // Facts and the posts the brief holds are not edited on the page; a client that sends none keeps what was read.
    facts: s.facts.length ? s.facts : stored.facts,
    examples: s.examples.length ? s.examples : stored.examples,
    formats: s.formats.length ? s.formats : stored.formats,
    angles: s.angles.length ? s.angles : stored.angles,
    hooks: s.hooks.length ? s.hooks : stored.hooks,
  };
}

Deno.serve(async (req) => {
  const pre = handleCors(req);
  if (pre) return pre;
  const admin = adminClient();
  const caller = await authenticate(req, admin);
  if (!caller) return jsonResponse({ error: 'unauthorized' }, 401);

  // A step of a run, started by this function on itself.
  if (caller.kind === 'cron') {
    const step = ((await req.json().catch(() => null)) ?? {}) as Body;
    const importId = str(step.import_id, 60);
    if (!UUID.test(importId)) return jsonResponse({ error: 'bad request' }, 400);
    if (step.action === 'pitch') {
      EdgeRuntime.waitUntil(pitchStored(admin, importId, step.more === true));
      return jsonResponse({ status: 'pitching' }, 202);
    }
    const index = Number(step.index);
    if (step.action !== 'write' || !Number.isInteger(index) || index < 0) return jsonResponse({ error: 'bad request' }, 400);
    EdgeRuntime.waitUntil(writeStored(admin, importId, index));
    return jsonResponse({ status: 'writing' }, 202);
  }
  if (caller.role !== 'campaign_manager') return jsonResponse({ error: 'forbidden' }, 403);
  if (!caller.companyId) return jsonResponse({ error: 'no active company' }, 400);
  const companyId = caller.companyId;
  aiCompany(companyId);

  const body = ((await req.json().catch(() => null)) ?? {}) as Body;

  if (body.action === 'write') {
    const importId = str(body.import_id, 60);
    const sent = tidyPost(body.post as Partial<ImportPost>);
    const index = Number(body.index);
    if (!importId || (!sent && !(Number.isInteger(index) && index >= 0))) return jsonResponse({ error: 'import_id and post are required' }, 400);
    return streamJsonResponse(async () => {
      const { data: row } = await admin.from('brief_imports').select('plan, sources').eq('id', importId).eq('company_id', companyId).maybeSingle();
      if (!row) return { error: 'That upload was not found. Add the brief again.' };
      const docs = await loadSources(admin, (row.sources ?? []) as StoredSource[]);
      const post = sent ?? pitchedOf(row.plan)[index];
      if (!post) return { error: 'That post was not found. Add the brief again.' };
      return fillBody(await writeImport(admin, { companyId, understanding: planUnderstanding(row.plan), post, docs }));
    });
  }

  if (body.action === 'done') {
    const importId = str(body.import_id, 60);
    if (!importId) return jsonResponse({ error: 'import_id is required' }, 400);
    const { data: row } = await admin.from('brief_imports').select('sources').eq('id', importId).eq('company_id', companyId).maybeSingle();
    const paths = pathsOf(row?.sources).filter((p) => p.startsWith(`${companyId}/`));
    if (paths.length) await admin.storage.from(BUCKET).remove(paths).catch(() => undefined);
    if (UUID.test(importId)) await admin.from('brief_imports').update({ done_at: stamp() }).eq('id', importId).eq('company_id', companyId);
    return jsonResponse({ ok: true });
  }

  // The posts of a brief already read: the first batch after the review page, or another batch on request.
  if (body.action === 'pitch') {
    const importId = str(body.import_id, 60);
    if (!UUID.test(importId)) return jsonResponse({ error: 'import_id is required' }, 400);
    const more = body.more === true;
    const work = async (emit: SseEmit): Promise<Record<string, unknown>> => {
      const { data: row } = await admin.from('brief_imports').select('plan, sources').eq('id', importId).eq('company_id', companyId).maybeSingle();
      if (!row) throw new Error('That upload was not found. Add the brief again.');
      const understanding = corrected(planUnderstanding(row.plan), body.understanding);
      const have = more ? pitchedOf(row.plan) : [];
      try {
        const docs = await loadSources(admin, (row.sources ?? []) as StoredSource[]);
        const posts = await pitchRun(admin, { importId, companyId, docs, understanding, have, background: false, emit });
        return { import_id: importId, count: posts.length, skipped: [], posts: posts.map((p, i) => ({ index: have.length + i, ...p })), understanding };
      } catch (e) {
        if (e instanceof ImportUnreadableError) throw e;
        console.error('brief-import: pitch failed', e);
        if (isAiCapError(e)) throw new Error(AI_CAP_MESSAGE);
        throw new Error("Couldn't make posts from that brief. Try again.");
      }
    };
    return wantsSse(req) ? sseResponse(work) : streamJsonResponse(() => work(() => undefined));
  }

  if (body.action === 'status' || body.action === 'rewrite' || body.action === 'confirm' || body.action === 'more') {
    const importId = str(body.import_id, 60);
    if (!UUID.test(importId)) return jsonResponse({ error: 'import_id is required' }, 400);
    const { data: found } = await admin.from('brief_imports').select(RUN_COLUMNS).eq('id', importId).eq('company_id', companyId).maybeSingle();
    const run = found as RunRow | null;
    if (!run || !run.status) return jsonResponse({ status: 'failed', reason: 'That upload was not found. Add the brief again.', posts: [] });
    if (body.action === 'rewrite') {
      const index = Number(body.index);
      if (!Number.isInteger(index) || index < 0) return jsonResponse({ error: 'index is required' }, 400);
      await admin.from('brief_import_posts').update({ status: 'queued', result: null, updated_at: stamp() }).eq('import_id', importId).eq('index', index).in('status', ['failed', 'done']);
      // Back to waiting on a post, so the push goes out again only if the manager is away when it lands.
      await admin.from('brief_imports').update({ status: 'listed', updated_at: stamp() }).eq('id', importId).eq('status', 'ready');
      await pump(admin, importId).catch(() => undefined);
      return jsonResponse({ ok: true });
    }
    if (body.action === 'confirm' || body.action === 'more') {
      const more = body.action === 'more';
      // Claimed in one update, so two taps start one pitch.
      const from = more ? ['ready', 'listed'] : ['understood'];
      const plan = more
        ? run.plan
        : ({ understanding: corrected(planUnderstanding(run.plan), body.understanding), posts: [] } satisfies ImportPlan);
      const { data: claimed } = await admin.from('brief_imports').update({ status: 'pitching', plan, updated_at: stamp() }).eq('id', importId).in('status', from).select('id');
      if (!claimed?.length) return jsonResponse({ ok: true, started: false });
      try {
        await kick({ action: 'pitch', import_id: importId, more });
      } catch (e) {
        console.error('brief-import: pitch not started', e instanceof Error ? e.message : e);
        await admin.from('brief_imports').update({ status: more ? 'ready' : 'understood', updated_at: stamp() }).eq('id', importId).eq('status', 'pitching');
        return jsonResponse({ error: READ_FAILED }, 500);
      }
      return jsonResponse({ ok: true, started: true });
    }
    return jsonResponse(await standing(admin, run));
  }

  if (body.action === 'list') {
    const since = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const { data } = await admin.from('brief_imports').select(RUN_COLUMNS).eq('company_id', companyId).eq('created_by', caller.userId).not('status', 'is', null).is('done_at', null).gte('created_at', since).order('created_at', { ascending: false }).limit(5);
    const imports = [];
    for (const run of (data ?? []) as RunRow[]) {
      const at = await standing(admin, run);
      const made = (at.posts as { status: string }[]).filter((p) => p.status === 'done').length;
      imports.push({
        id: run.id,
        name: run.name ?? '',
        // 'review': the brief is read and waits for the manager to look at what was understood.
        status: at.status === 'understood' ? 'review' : at.status === 'ready' ? (made ? 'ready' : 'failed') : at.status === 'failed' ? 'failed' : 'making',
        count: made,
      });
    }
    return jsonResponse({ imports });
  }

  if (body.action !== 'plan') return jsonResponse({ error: 'unknown action' }, 400);

  const files = (Array.isArray(body.files) ? body.files : [])
    .map((f) => ({ path: str(f?.path, 400), name: str(f?.name, 200), mime: str(f?.mime, 100) }))
    .filter((f) => f.path)
    .slice(0, MAX_SOURCES);
  const links = (Array.isArray(body.links) ? body.links : []).map((l) => str(l, 800)).filter(Boolean).slice(0, MAX_SOURCES);
  if (!files.length && !links.length) return jsonResponse({ error: 'Add a file or a link first.' }, 400);
  for (const f of files) {
    if (!f.path.startsWith(`${companyId}/`) || f.path.includes('..')) return jsonResponse({ error: 'That file belongs to another company.' }, 403);
  }

  const background = body.background === true;
  const review = body.review === true;
  const importId = crypto.randomUUID();

  const work = async (emit: SseEmit): Promise<Record<string, unknown>> => {
    void sweep(admin, companyId, new Set(files.map((f) => f.path)));
    const skipped: Array<{ name: string; reason: string }> = [];

    const read = (await Promise.all([
      ...files.map(async (f) => {
        const name = f.name || f.path.split('/').pop() || 'Document';
        try {
          const { data, error } = await admin.storage.from(BUCKET).download(f.path);
          if (error || !data) throw new DocReadError(`${name} did not finish uploading. Try it again.`);
          // The upload is the file itself; what is found inside it (pictures, link addresses) has no copy in the bucket yet.
          return readFile(new Uint8Array(await data.arrayBuffer()), name, f.mime).map((doc, i) => ({ doc, path: i === 0 ? (f.path as string | null) : null, main: i === 0 }));
        } catch (e) {
          console.error('brief-import: file not read', name, e);
          skipped.push({ name, reason: reasonOf(e, `${name} could not be read. Export it as a PDF and try again.`) });
          return [];
        }
      }),
      ...links.map(async (link) => {
        try {
          return (await readLinkAll(link)).map((doc, i) => ({ doc, path: null as string | null, main: i === 0 }));
        } catch (e) {
          console.error('brief-import: link not read', link, e);
          skipped.push({ name: link, reason: reasonOf(e, 'That link could not be read. Add the file instead.') });
          return [];
        }
      }),
    ])).flat();

    emit('sources', { read: read.filter((r) => r.main).map((r) => ({ name: r.doc.name, kind: r.doc.kind })), skipped });
    if (background) await admin.from('brief_imports').update({ skipped, name: read.find((r) => r.main)?.doc.name ?? null, updated_at: stamp() }).eq('id', importId);
    if (!read.length) throw new Error(skipped[0]?.reason ?? 'Nothing could be read.');
    const docs = read.map((r) => r.doc);

    try {
      // The brief is read and its files kept side by side. Nothing is pitched until what it says is stored.
      const [understanding, sources] = await Promise.all([
        readBrief({ companyId, docs, onPart: (done, of) => emit('reading', { done, of }) }),
        storeSources(admin, companyId, importId, read),
      ]);
      const plan = { understanding, posts: [] } satisfies ImportPlan;
      const { error } = background
        ? await admin.from('brief_imports').update({ sources, plan, ...(review ? { status: 'understood' } : { status: 'pitching' }), updated_at: stamp() }).eq('id', importId)
        : await admin.from('brief_imports').insert({ id: importId, company_id: companyId, created_by: caller.userId, sources, plan });
      if (error) throw new Error(error.message);
      emit('understanding', { import_id: importId, understanding });
      emit('ready', { import_id: importId });

      // What the brief says is company knowledge: the brain reads it on its next scan.
      for (const { doc: d, main } of read) {
        if (d.kind !== 'text' || !main) continue;
        void addSource(admin, { companyId, kind: 'upload', content: d.text, title: d.name, createdBy: caller.userId, meta: { via: 'brief-import', import_id: importId } })
          .catch((e) => console.error('brief-import: brain source not added', e));
      }

      // The manager looks at what was understood before anything is made. If they left, a push brings them back to it.
      if (review && background) {
        try {
          await sendPush(admin, await recipientsForProfiles(admin, [caller.userId]), {
            title: 'Your brief is read!',
            body: read.find((r) => r.main)?.doc.name ?? 'Your brief is read!',
            data: { event: 'brief_import_read', company_id: companyId, deep_link: managerLink(companyId, 'brief-import', importId), import_id: importId },
          });
        } catch (e) {
          console.error('brief-import: push failed', e instanceof Error ? e.message : e);
        }
      }
      if (review) return { import_id: importId, count: 0, skipped, posts: [], understanding, review: true, summary: '' };

      const posts = await pitchRun(admin, { importId, companyId, docs, understanding, have: [], background, emit });
      return { import_id: importId, count: posts.length, skipped, posts: posts.map((p, index) => ({ index, ...p })), understanding, review: false, summary: '' };
    } catch (e) {
      if (e instanceof ImportUnreadableError) throw e;
      console.error('brief-import: plan failed', e);
      // Trying again cannot help here, so it says what is wrong.
      if (isAiCapError(e)) throw new Error(AI_CAP_MESSAGE);
      throw new Error("Couldn't read that brief. Try again.");
    }
  };
  if (background) {
    const { error } = await admin.from('brief_imports').insert({ id: importId, company_id: companyId, created_by: caller.userId, status: 'reading', sources: [], plan: { understanding: tidyUnderstanding(null), posts: [] } satisfies ImportPlan });
    if (error) {
      console.error('brief-import: run not started', error.message);
      return jsonResponse({ error: READ_FAILED }, 500);
    }
    EdgeRuntime.waitUntil(
      work(() => undefined).catch(async (e) => {
        // Posts already found are kept and written; with none, the run failed and says why.
        const { count } = await admin.from('brief_import_posts').select('index', { count: 'exact', head: true }).eq('import_id', importId);
        if (count) {
          await admin.from('brief_imports').update({ status: 'listed', updated_at: stamp() }).eq('id', importId).in('status', ['reading', 'pitching']);
          await pump(admin, importId).catch(() => undefined);
          await settle(admin, importId).catch(() => undefined);
        } else {
          await admin.from('brief_imports').update({ status: 'failed', error: e instanceof Error && e.message ? e.message : READ_FAILED, updated_at: stamp() }).eq('id', importId);
        }
      }),
    );
    return jsonResponse({ import_id: importId }, 202);
  }
  // A build from before the stream asks for one JSON body and gets the whole list at the end.
  return wantsSse(req) ? sseResponse(work) : streamJsonResponse(() => work(() => undefined));
});
