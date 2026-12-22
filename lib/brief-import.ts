/**
 * Upload a brief, get a batch of saved posts. The manager adds files or
 * links; the brief-import edge function reads them and says what the brief
 * holds (its rules word for word, the posts in it, what is missing); the
 * manager corrects that (`confirmImport`); then the posts are pitched one by
 * one and each is written and held to the brief's rules. The brief decides
 * how many posts there are, and `moreImport` adds another batch. A written
 * post saves to the Briefs library exactly as a Fill in with AI brief does
 * (`importSaveInput`).
 */
import * as DocumentPicker from 'expo-document-picker';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { callAi, guidedPlanOf, type FillResponse, type GuidedPlan } from './brief-ai';
import { LONG_TEXT_NOTES } from './long-text';
import type { SaveBriefInput } from './brief-library-api';
import { emptyGuided, newClip, outlineLine, uid, type BriefType, type GuidedState } from './brief-library';
import { supabase } from './supabase';

export const IMPORT_BUCKET = 'brief-imports';
export const MAX_SOURCES = 8;
/** The picker and the server both stop at this size. */
export const MAX_FILE_BYTES = 24 * 1024 * 1024;
/** Posts written at once. Each is its own request. */
export const WRITE_PARALLEL = 10;
/**
 * The first write reads the documents and leaves them cached for the others.
 * The rest start this long after it, so they read the cache instead of the files.
 */
export const WARM_MS = 2500;
const PLAN_TIMEOUT_MS = 150_000;
const WRITE_TIMEOUT_MS = 150_000;

export type ImportSource =
  | { id: string; kind: 'file'; name: string; uri: string; mime: string; size: number | null; file?: Blob }
  | { id: string; kind: 'link'; name: string; url: string };

/** A post as the server names it. Sent back as it came when the post is written. */
export type PlannedPost = {
  index: number;
  title: string;
  type: BriefType;
  /** 'document': the brief holds this post. 'pattern': new, on a shape the brief gave. 'new': new, to its rules. */
  origin: 'document' | 'pattern' | 'new';
  angle: string;
  hook: string;
  source?: string;
  direction?: string;
  /** The example video the brief points to for this post. */
  link?: string;
  creator?: string;
  scene?: string;
  hookStyle?: string;
  situation?: string;
};

/** A rule of the brief, kept in its own words. Sent back as it came, changed or not. */
export type BriefRule = {
  id: string;
  kind: 'say' | 'show' | 'never_say' | 'never_show' | 'tag' | 'disclosure' | 'cta' | 'claim' | 'format' | 'tone' | 'other';
  text: string;
  applies: string;
  need: 'all' | 'one' | 'none' | 'judge';
  where: string;
  exact: string[];
  /** Added or reworded on the review page. */
  byManager?: boolean;
};

/** What Noni took from the brief. The manager sees this before any post is made. */
export type Understanding = {
  productName: string;
  product: string;
  audience: string;
  tone: string;
  /** Posts the brief asks for; 0 when it does not say. */
  asked: number;
  /** The brief gives direction for posts beyond the ones it holds. */
  open: boolean;
  rules: BriefRule[];
  facts: { id: string; wording: string; qualifier: string | null }[];
  /** Posts the brief already holds. */
  examples: { name: string; kind: 'script' | 'template' | 'idea' | 'reference'; type: BriefType; text: string; link: string }[];
  formats: string[];
  angles: string[];
  hooks: string[];
  limits: { tagsMin: number; tagsMax: number; secondsMin: number; secondsMax: number; slidesMin: number; slidesMax: number };
  /** What the brief never says and the posts need. */
  gaps: { question: string; why: string; answer?: string }[];
  leftOut: string[];
  read: { parts: number; chars: number; cut: boolean };
};

/** What is still wrong with a written post after its rewrites: a rule of the brief it breaks, or something it states that the brief does not give. */
export type PostFlag = { kind: 'rule' | 'fact'; rule?: string; message: string };

/** How many posts the brief makes, when it says: the number it asks for, else the posts it holds when it asks for nothing more. Null when it is left to the ideas. */
export function postsToMake(u: Understanding): number | null {
  if (u.asked > 0) return Math.min(60, u.asked);
  const held = u.examples.filter((e) => e.kind !== 'reference').length;
  return held > 0 && !u.open ? Math.min(60, held) : null;
}

/** A rule after the manager changed its words: what code looked for is kept only where the new words still say it. */
export function rewordRule(rule: BriefRule, words: string): BriefRule {
  const exact = rule.exact.filter((e) => words.toLowerCase().includes(e.toLowerCase()));
  return { ...rule, text: words, byManager: true, exact, need: exact.length ? rule.need : 'judge' };
}
export type Skipped = { name: string; reason: string };
export type ImportPlanResult = { importId: string; count: number; skipped: Skipped[] };

/** What the plan reports while it runs. */
export type PlanHandlers = {
  /** The files are uploaded and the server has opened them. */
  onSources?: (skipped: Skipped[]) => void;
  /** A post was found. They arrive in order. */
  onPost?: (post: PlannedPost) => void;
  /** Posts can be written from now on. */
  onReady?: (importId: string) => void;
  signal?: AbortSignal;
};

export type WrittenPost = { index: number; type: BriefType; plan: GuidedPlan; /** The example video the brief points to for this post. */ link?: string; /** The views that video had when it was read. */ views?: number | null; /** What the rule check could not put right. */ flags?: PostFlag[] };

/** What the picker offers: documents, slides, sheets, text and pictures of pages. */
const PICK_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/rtf',
  'text/*',
  'image/jpeg',
  'image/png',
  'image/webp',
];

export function fileSizeLabel(bytes: number | null): string {
  if (!bytes) return '';
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Opens the system file picker. Returns the files picked, and the names of any that are too large. */
export async function pickImportFiles(): Promise<{ sources: ImportSource[]; tooLarge: string[] }> {
  const result = await DocumentPicker.getDocumentAsync({ type: PICK_TYPES, multiple: true, copyToCacheDirectory: true, base64: false });
  if (result.canceled || !result.assets) return { sources: [], tooLarge: [] };
  const sources: ImportSource[] = [];
  const tooLarge: string[] = [];
  for (const a of result.assets) {
    if ((a.size ?? 0) > MAX_FILE_BYTES) {
      tooLarge.push(a.name);
      continue;
    }
    sources.push({ id: uid(), kind: 'file', name: a.name, uri: a.uri, mime: a.mimeType ?? '', size: a.size ?? null, file: a.file });
  }
  return { sources, tooLarge };
}

/** A pasted address as a link source, or null when it is not one. */
export function linkSource(raw: string): ImportSource | null {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (!url.hostname.includes('.')) return null;
  const host = url.hostname.replace(/^www\./, '');
  const name = /google\.com$/.test(host) ? (url.pathname.includes('/spreadsheets/') ? 'Google Sheet' : url.pathname.includes('/presentation/') ? 'Google Slides' : 'Google Doc')
    : /notion\.(so|site)$/.test(host) ? 'Notion page'
    : host;
  return { id: uid(), kind: 'link', name, url: url.href };
}

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(-80) || 'file';

async function uploadFile(companyId: string, src: Extract<ImportSource, { kind: 'file' }>): Promise<{ path: string; name: string; mime: string }> {
  const path = `${companyId}/${uid()}-${safeName(src.name)}`;
  // On the web the picker hands over the file itself; on a phone the bytes are read from the cached copy.
  const body = Platform.OS === 'web' ? src.file ?? (await (await fetch(src.uri)).blob()) : await new File(src.uri).arrayBuffer();
  const { error } = await supabase.storage.from(IMPORT_BUCKET).upload(path, body, { contentType: src.mime || 'application/octet-stream', upsert: false });
  if (error) throw new Error(`${src.name} did not upload. Check your connection and try again.`);
  return { path, name: src.name, mime: src.mime };
}

/** One `event:` block of a text/event-stream body, or null when it carries no data. */
export function parseSseBlock(block: string): { event: string; data: Record<string, unknown> } | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue;
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  try {
    const parsed: unknown = JSON.parse(data.join('\n'));
    return parsed && typeof parsed === 'object' ? { event, data: parsed as Record<string, unknown> } : null;
  } catch {
    return null;
  }
}

const TYPES: readonly BriefType[] = ['Talking Head', 'Long Text', 'Slideshow', 'Greenscreen'];
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

function postOf(data: Record<string, unknown>): PlannedPost | null {
  const index = Number(data.index);
  const title = text(data.title).trim();
  if (!Number.isInteger(index) || index < 0 || !title) return null;
  const type = TYPES.includes(data.type as BriefType) ? (data.type as BriefType) : 'Talking Head';
  const origin = data.origin === 'new' ? 'new' : data.origin === 'pattern' ? 'pattern' : 'document';
  return { index, title, type, origin, angle: text(data.angle), hook: text(data.hook), source: text(data.source), direction: text(data.direction), link: text(data.link), creator: text(data.creator), scene: text(data.scene), hookStyle: text(data.hookStyle), situation: text(data.situation) };
}

const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** What the server understood, with every list present. */
export function understandingOf(raw: unknown): Understanding | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Partial<Understanding>;
  const l = (u.limits ?? {}) as Partial<Understanding['limits']>;
  return {
    productName: text(u.productName),
    product: text(u.product),
    audience: text(u.audience),
    tone: text(u.tone),
    asked: num(u.asked),
    open: u.open === true,
    rules: list<BriefRule>(u.rules).filter((r) => r && typeof r.text === 'string' && r.text.trim()),
    facts: list<Understanding['facts'][number]>(u.facts),
    examples: list<Understanding['examples'][number]>(u.examples),
    formats: list<string>(u.formats),
    angles: list<string>(u.angles),
    hooks: list<string>(u.hooks),
    limits: { tagsMin: num(l.tagsMin), tagsMax: num(l.tagsMax), secondsMin: num(l.secondsMin), secondsMax: num(l.secondsMax), slidesMin: num(l.slidesMin), slidesMax: num(l.slidesMax) },
    gaps: list<Understanding['gaps'][number]>(u.gaps).filter((g) => g && typeof g.question === 'string'),
    leftOut: list<string>(u.leftOut),
    read: { parts: num(u.read?.parts), chars: num(u.read?.chars), cut: !!u.read?.cut },
  };
}

const flagsOf = (res: FillResponse | null | undefined): PostFlag[] => list<PostFlag>((res as { check?: { flags?: unknown } } | null | undefined)?.check?.flags).filter((f) => f && typeof f.message === 'string');

/**
 * Uploads the files, then has the server read everything and name the posts,
 * reporting each as it is found. Throws with a sentence the manager can act on.
 */
export async function planImport(companyId: string, sources: ImportSource[], handlers: PlanHandlers = {}): Promise<ImportPlanResult> {
  const baseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!baseUrl || !anonKey) throw new Error('Supabase is not configured');
  const files = await Promise.all(sources.filter((s): s is Extract<ImportSource, { kind: 'file' }> => s.kind === 'file').map((s) => uploadFile(companyId, s)));
  const links = sources.flatMap((s) => (s.kind === 'link' ? [s.url] : []));
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('You are signed out');

  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PLAN_TIMEOUT_MS);
  const onAbort = () => stop.abort();
  handlers.signal?.addEventListener('abort', onAbort);
  try {
    const doFetch = (Platform.OS === 'web' ? fetch.bind(globalThis) : expoFetch) as typeof fetch;
    const response = await doFetch(`${baseUrl}/functions/v1/brief-import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', apikey: anonKey, Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action: 'plan', files, links }),
      signal: stop.signal,
    });
    if (!response.ok) {
      let message = "Couldn't read that brief. Try again.";
      try {
        const json = JSON.parse(await response.text()) as { error?: unknown };
        if (typeof json.error === 'string' && response.status < 500) message = json.error;
      } catch {
        // keep the plain message
      }
      throw new Error(message);
    }

    let result: ImportPlanResult | null = null;
    let failure: string | null = null;
    const read = (block: string) => {
      const e = parseSseBlock(block);
      if (!e) return;
      if (e.event === 'sources') handlers.onSources?.(Array.isArray(e.data.skipped) ? (e.data.skipped as Skipped[]) : []);
      else if (e.event === 'post') {
        const post = postOf(e.data);
        if (post) handlers.onPost?.(post);
      } else if (e.event === 'ready') handlers.onReady?.(text(e.data.import_id));
      else if (e.event === 'result') result = { importId: text(e.data.import_id), count: Number(e.data.count) || 0, skipped: Array.isArray(e.data.skipped) ? (e.data.skipped as Skipped[]) : [] };
      else if (e.event === 'error') failure = text(e.data.message) || "Couldn't read that brief. Try again.";
    };
    if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
        let cut = buffer.indexOf('\n\n');
        while (cut >= 0) {
          read(buffer.slice(0, cut));
          buffer = buffer.slice(cut + 2);
          cut = buffer.indexOf('\n\n');
        }
      }
      if (buffer.trim()) read(buffer);
    } else {
      for (const block of (await response.text()).replace(/\r\n/g, '\n').split('\n\n')) read(block);
    }
    if (failure) throw new Error(failure);
    const done = result as ImportPlanResult | null;
    if (!done?.importId || !done.count) throw new Error('No posts came back from that brief. Try a different file.');
    return done;
  } catch (e) {
    if (stop.signal.aborted && !handlers.signal?.aborted) throw new Error('That took too long. Try again.');
    throw e;
  } finally {
    clearTimeout(timer);
    handlers.signal?.removeEventListener('abort', onAbort);
  }
}

/** Writes one listed post. Throws when the writer fails; the caller offers a retry. */
export async function writeImportPost(importId: string, post: PlannedPost): Promise<WrittenPost> {
  const res = await callAi<FillResponse>('brief-import', { action: 'write', import_id: importId, post }, WRITE_TIMEOUT_MS);
  const plan = guidedPlanOf(res, emptyGuided(), post.type);
  if (!plan.clips.length) throw new Error('empty plan');
  return { index: post.index, type: post.type, plan: { ...plan, title: plan.title || post.title }, link: post.link || '', flags: flagsOf(res) };
}

// ---------------------------------------------------------------- a run on the server
//
// The app does not drive the upload itself: brief-import reads the brief,
// waits for the manager to look at what it understood, then pitches the posts,
// writes each one and sends a push when they are ready, with or without the
// app open. The app starts a run and looks in on it.

/** What looking in on a run reports. Every handler is called once per change. */
export type FollowImportHandlers = {
  onSources?: (skipped: Skipped[]) => void;
  /** A post was found. They arrive in order. */
  onPost?: (post: PlannedPost) => void;
  /** A post is waiting or being written (again, after a retry). */
  onWriting?: (index: number) => void;
  onWritten?: (written: WrittenPost) => void;
  onFailed?: (index: number) => void;
  /** Every post of this batch has been found. */
  onListed?: () => void;
  signal?: AbortSignal;
};

/** A run as the Briefs tab lists it. 'review': the brief is read and waits for the manager to look at what was understood. */
export type ImportRun = { id: string; name: string; status: 'making' | 'review' | 'ready' | 'failed'; count: number };

/** How a look at a run ended: the brief is read and waits for the manager, or every post is written. */
export type FollowEnd = { at: 'understood'; understanding: Understanding } | { at: 'done' };

type RunStatus = {
  status?: 'reading' | 'understood' | 'pitching' | 'listed' | 'ready' | 'failed';
  understanding?: unknown;
  /** Why the brief could not be read. */
  reason?: string | null;
  error?: string;
  skipped?: Skipped[];
  posts?: (Record<string, unknown> & { status?: string; result?: FillResponse | null })[];
};

const FOLLOW_MS = 2500;
const FOLLOW_MAX_MS = 20 * 60_000;
const READ_FAILED = "Couldn't read that brief. Try again.";

/** Uploads the files and starts a run. Answers its id; the run goes on without the app, and stops once the brief is read. */
export async function beginImport(companyId: string, sources: ImportSource[]): Promise<string> {
  const files = await Promise.all(sources.filter((s): s is Extract<ImportSource, { kind: 'file' }> => s.kind === 'file').map((s) => uploadFile(companyId, s)));
  const links = sources.flatMap((s) => (s.kind === 'link' ? [s.url] : []));
  const res = await callAi<{ import_id?: string; error?: string }>('brief-import', { action: 'plan', background: true, review: true, files, links }, 60_000);
  if (!res.import_id) throw new Error(READ_FAILED);
  return res.import_id;
}

/** The manager has looked at what was read: the posts are pitched from it, as corrected. */
export async function confirmImport(importId: string, understanding: Understanding): Promise<void> {
  await callAi<{ ok?: boolean; error?: string }>('brief-import', { action: 'confirm', import_id: importId, understanding }, 30_000);
}

/** Another batch from the same brief, repeating nothing already pitched. It may add none. */
export async function moreImport(importId: string): Promise<void> {
  await callAi<{ ok?: boolean; error?: string }>('brief-import', { action: 'more', import_id: importId }, 30_000);
}

/**
 * Looks in on a run until the brief is read and waits for the manager, or
 * until every post is written or failed. Stopping (the signal) leaves the run
 * going. Throws with a sentence the manager can act on when the brief could
 * not be read.
 */
export async function followImport(importId: string, handlers: FollowImportHandlers = {}): Promise<FollowEnd> {
  const until = Date.now() + FOLLOW_MAX_MS;
  const last = new Map<number, string>();
  let misses = 0;
  let listed = false;
  let sourced = false;
  while (Date.now() < until) {
    if (handlers.signal?.aborted) throw new Error('stopped');
    const res = await callAi<RunStatus>('brief-import', { action: 'status', import_id: importId }, 30_000).catch(() => null);
    if (handlers.signal?.aborted) throw new Error('stopped');
    if (!res?.status) {
      misses += 1;
      if (misses >= 8) throw new Error(READ_FAILED);
    } else {
      misses = 0;
      const busy = res.status === 'reading' || res.status === 'pitching';
      if (!sourced && (res.status !== 'reading' || res.skipped?.length)) {
        sourced = true;
        handlers.onSources?.(Array.isArray(res.skipped) ? res.skipped : []);
      }
      let pending = 0;
      for (const raw of Array.isArray(res.posts) ? res.posts : []) {
        const post = postOf(raw);
        if (!post) continue;
        const was = last.get(post.index);
        const now = text(raw.status) || 'queued';
        if (was === undefined) handlers.onPost?.(post);
        if (now === 'queued' || now === 'writing') pending += 1;
        if (was === now) continue;
        last.set(post.index, now);
        if (now === 'done' && raw.result) {
          const plan = guidedPlanOf(raw.result, emptyGuided(), post.type);
          if (plan.clips.length) handlers.onWritten?.({ index: post.index, type: post.type, plan: { ...plan, title: plan.title || post.title }, link: post.link || '', flags: flagsOf(raw.result) });
          else handlers.onFailed?.(post.index);
        } else if (now === 'failed') handlers.onFailed?.(post.index);
        else if (was !== undefined) handlers.onWriting?.(post.index);
      }
      if (res.status === 'failed') throw new Error(res.reason?.trim() || READ_FAILED);
      if (res.status === 'understood') {
        const understanding = understandingOf(res.understanding);
        if (!understanding) throw new Error(READ_FAILED);
        return { at: 'understood', understanding };
      }
      if (!busy && !listed) {
        listed = true;
        handlers.onListed?.();
      }
      if (!busy && !pending) return { at: 'done' };
    }
    await new Promise((r) => setTimeout(r, FOLLOW_MS));
  }
  throw new Error('That took too long. Try again.');
}

/** Has one post of a run written again. */
export async function retryImportPost(importId: string, index: number): Promise<void> {
  await callAi<{ ok?: boolean; error?: string }>('brief-import', { action: 'rewrite', import_id: importId, index }, 30_000);
}

/** The manager's runs for the company they have open: being made, ready to look at, or failed. */
export async function importRuns(): Promise<ImportRun[]> {
  const res = await callAi<{ imports?: ImportRun[]; error?: string }>('brief-import', { action: 'list' }, 30_000).catch(() => null);
  return Array.isArray(res?.imports) ? res.imports : [];
}

/** The manager saved or left: the uploaded files are removed. Never throws. */
export function finishImport(importId: string): void {
  void callAi<{ ok?: boolean; error?: string }>('brief-import', { action: 'done', import_id: importId }, 20_000).catch(() => undefined);
}

/** Runs `work` over `items`, at most `limit` at a time. Never rejects: `work` reports its own failures. */
export async function pool<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await work(item).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
}

/** A written post as the template it becomes: what the review shows, and what the editor changes. */
export function guidedOf(post: WrittenPost): GuidedState {
  const { plan } = post;
  return { ...emptyGuided(), title: plan.title.trim(), link: post.link || '', ...(post.views && post.views > 0 ? { refViews: post.views } : {}), phrase: plan.phrase, clips: plan.clips, caption: plan.caption, tags: plan.tags, angle: plan.angle, outlineNote: plan.outlineNote, ai: plan.ai, filled: true };
}

/** A written post as the Briefs library saves it: the same shape Create writes after Fill in with AI. `edited` is the template after the manager changed it in review. */
export function importSaveInput(post: WrittenPost, id: string = uid(), edited?: GuidedState): SaveBriefInput {
  const { plan, type } = post;
  const title = (edited?.title ?? plan.title).trim();
  if (type === 'Long Text') {
    const first = (edited?.clips ?? plan.clips)[0];
    const onScreen = first?.doc?.texts[0]?.text ?? first?.onScreen ?? '';
    const lt = { title, onScreen, notes: LONG_TEXT_NOTES, doc: null, ai: plan.ai, ...(edited?.linkNotes ? { linkNotes: edited.linkNotes } : {}) };
    return { id, type, kind: 'Guided', noTwin: true, title, notes: lt.notes, link: post.link || '', lt, clips: [newClip(lt.notes, { onScreen, doc: null })] };
  }
  const g: GuidedState = edited ?? guidedOf(post);
  const phrase = (g.phrase || g.title).trim();
  // A slide has no spoken line, so it adds no row of its own.
  const notes = [`Search: ${phrase}`].concat(g.clips.flatMap((c, i) => (c.text.trim() ? [`${i === 0 ? 'Hook' : `Clip ${i}`}: ${c.text}`] : []))).join('\n');
  return {
    id,
    type,
    kind: 'Guided',
    title,
    notes,
    outlineNotes: outlineLine(title, g.outlineNote),
    link: g.link || '',
    g,
    audio: g.audio,
    caption: g.caption,
    tags: g.tags,
    clips: g.clips.map((c) => ({ ...c, green: type === 'Greenscreen' && (g.fullGreen || c.green), gs: null })),
  };
}
