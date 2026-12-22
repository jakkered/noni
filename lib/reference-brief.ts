/**
 * Add link: the manager pastes a TikTok or Instagram post and gets that post
 * as it is, word for word and clip by clip, with one part made the company's
 * plug, saved as a template. Two server steps:
 *
 *   readReference   reference-analyze watches, listens to and reads the post
 *                   (polled; one to three minutes) and says what kind of
 *                   brief it is. Nobody picks a post type.
 *   writeReference  brief-fill writes the brief on the post's skeleton, with
 *                   the manager's note deciding what changes.
 *
 * The written post saves through the same path as an uploaded brief
 * (`importSaveInput`).
 */
import { callAi, guidedPlanOf, linkFrom, type FillResponse } from './brief-ai';
import type { WrittenPost } from './brief-import';
import { BRIEF_TYPES, emptyGuided, type BriefType } from './brief-library';
import { supabase } from './supabase';

/** What the reader is doing now. */
export type ReadPhase = 'reading' | 'transcribing' | 'sampling_frames' | 'reading_slides' | 'analyzing';

/** What the post turned out to be. */
export type ReferenceRead = {
  type: BriefType;
  platform: 'tiktok' | 'instagram';
  media: 'video' | 'slideshow';
  author: string | null;
  seconds: number | null;
  slides: number;
  views: number | null;
};

export type ReadHandlers = { onPhase?: (phase: ReadPhase) => void; signal?: AbortSignal };

const POLL_MS = 3000;
/** The reader's own limit is about three minutes; a run still going after this died. */
const READ_MAX_MS = 5 * 60_000;
const WRITE_TIMEOUT_MS = 150_000;
const GENERIC = "Couldn't read that post. Try again.";

/** The TikTok or Instagram post address in pasted text (a share message, a bare link), or null. */
export function socialLink(raw: string): string | null {
  const found = linkFrom(raw.trim());
  if (!found) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(found) ? found : `https://${found}`);
    return /(^|\.)(tiktok|instagram)\.com$/i.test(url.hostname) && url.pathname.length > 1 ? url.href : null;
  } catch {
    return null;
  }
}

/** "tiktok.com/@name/video/…" without the scheme or the tracking query. */
export function linkLabel(link: string): string {
  try {
    const url = new URL(link);
    return `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return link;
  }
}

type AnalyzeResponse = {
  status?: 'pending' | 'done' | 'failed';
  phase?: ReadPhase;
  reason?: string;
  brief_type?: string;
  analysis?: {
    platform?: string;
    media?: string;
    author?: string | null;
    duration_ms?: number | null;
    slides?: unknown[] | number;
    metrics?: { views?: number | null };
  };
  error?: string;
};

const PHASES: readonly ReadPhase[] = ['reading', 'transcribing', 'sampling_frames', 'reading_slides', 'analyzing'];

function readOf(res: Pick<AnalyzeResponse, 'analysis' | 'brief_type'>): ReferenceRead {
  const a = res.analysis ?? {};
  return {
    type: BRIEF_TYPES.includes(res.brief_type as BriefType) ? (res.brief_type as BriefType) : 'Talking Head',
    platform: a.platform === 'instagram' ? 'instagram' : 'tiktok',
    media: a.media === 'slideshow' ? 'slideshow' : 'video',
    author: a.author?.trim() || null,
    seconds: a.duration_ms ? Math.max(1, Math.round(a.duration_ms / 1000)) : null,
    slides: Array.isArray(a.slides) ? a.slides.length : typeof a.slides === 'number' ? a.slides : 0,
    views: typeof a.metrics?.views === 'number' ? a.metrics.views : null,
  };
}

async function ask(link: string, force: boolean): Promise<AnalyzeResponse | null> {
  const { data, error } = await supabase.functions.invoke<AnalyzeResponse>('reference-analyze', { body: force ? { url: link, force: true } : { url: link }, timeout: 30_000 });
  if (error) {
    // A 4xx carries a sentence for the manager (a link that is not a post).
    try {
      const ctx = (error as { context?: Response }).context;
      const json = ctx && typeof ctx.json === 'function' ? ((await ctx.json()) as AnalyzeResponse) : null;
      if (json?.error && ctx && ctx.status < 500) return { status: 'failed', reason: json.error };
    } catch {
      // keep going: a dropped poll is tried again
    }
    return null;
  }
  return data ?? null;
}

/**
 * Has the post read and waits for it. Throws with a sentence the manager can
 * act on when it cannot be read.
 */
export async function readReference(link: string, handlers: ReadHandlers = {}): Promise<ReferenceRead> {
  const until = Date.now() + READ_MAX_MS;
  let first = true;
  let misses = 0;
  while (Date.now() < until) {
    if (handlers.signal?.aborted) throw new Error('stopped');
    const res = await ask(link, false);
    if (!res?.status) {
      misses += 1;
      if (misses >= 4) throw new Error(GENERIC);
    } else if (res.status === 'done') {
      return readOf(res);
    } else if (res.status === 'failed') {
      // A failure stored by an earlier try is not this one's answer: the post is read again, once.
      if (!first) throw new Error(res.reason?.trim() || GENERIC);
      const again = await ask(link, true);
      if (again?.status === 'failed') throw new Error(again.reason?.trim() || GENERIC);
      if (again?.status === 'done') return readOf(again);
      handlers.onPhase?.('reading');
    } else {
      misses = 0;
      if (res.phase && PHASES.includes(res.phase)) handlers.onPhase?.(res.phase);
    }
    first = false;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error('That took too long. Try again.');
}

/**
 * Writes the post on the reference's skeleton. `note` is what the manager
 * said about it ("same thing but for college recruiting"). The server takes
 * the kind of brief from the post and says which it was.
 */
export async function writeReference(link: string, note: string, captionOnly = false): Promise<WrittenPost> {
  const res = await callAi<FillResponse & { type?: string; caption_only?: boolean }>('brief-fill', {
    mode: 'guided', type: 'auto', link, linkNotes: note.trim(), ...(captionOnly ? { captionOnly: true } : {}),
  }, WRITE_TIMEOUT_MS);
  if (captionOnly && !res.caption_only) throw new Error("Couldn't read the caption.");
  return writtenOf(res, link);
}

// ---------------------------------------------------------------- a run on the server
//
// reference-post reads the post, writes the new one and sends a push when it
// is ready, with or without the app open. The app starts a run and looks in
// on it; leaving the screen (or the app) changes nothing.

export class ReferencePostFailure extends Error {
  constructor(message: string, readonly canUseCaption: boolean) {
    super(message);
  }
}

type PostResponse = Omit<AnalyzeResponse, 'status'> & {
  can_use_caption?: boolean;
  id?: string;
  url?: string;
  note?: string;
  status?: 'reading' | 'writing' | 'ready' | 'failed';
  result?: FillResponse & { type?: string };
};

/** A run as the Briefs tab lists it. */
export type LinkPost = { id: string; url: string; /** Started by Noni for a reference video, not by the manager. */ auto?: boolean; /** Why a failed run failed. */ error?: string | null; status: 'reading' | 'writing' | 'ready' | 'failed'; title: string | null };

export type FollowHandlers = ReadHandlers & { onRead?: (read: ReferenceRead) => void; onLink?: (url: string, note: string) => void };

async function post<T>(body: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await supabase.functions.invoke<T>('reference-post', { body, timeout: 30_000 });
  if (error) {
    // A 4xx carries a sentence for the manager (a link that is not a post).
    let said: string | null = null;
    try {
      const ctx = (error as { context?: Response }).context;
      const json = ctx && ctx.status < 500 && typeof ctx.json === 'function' ? ((await ctx.json()) as { error?: string }) : null;
      said = json?.error ?? null;
    } catch {
      // no body to read
    }
    if (said) throw new Error(said);
    return null;
  }
  return data ?? null;
}

function writtenOf(res: FillResponse & { type?: string }, link: string, views: number | null = null): WrittenPost {
  const type: BriefType = BRIEF_TYPES.includes(res.type as BriefType) ? (res.type as BriefType) : 'Talking Head';
  const plan = guidedPlanOf(res, emptyGuided(), type);
  if (!plan.clips.length) throw new Error('empty plan');
  return { index: 0, type, plan, link, views };
}

/** Starts a run for this link and answers its id. The run goes on without the app. */
export async function startPost(link: string, note: string, auto = false): Promise<string> {
  let res: { id?: string } | null = null;
  try {
    res = await post<{ id?: string }>({ url: link, note: note.trim(), ...(auto ? { auto: true } : {}) });
  } catch (e) {
    throw new Error(e instanceof Error && /paste/i.test(e.message) ? e.message : GENERIC);
  }
  if (!res?.id) throw new Error(GENERIC);
  return res.id;
}

/** Looks in on a run until its post is written. Stopping (the signal) leaves the run going. */
export async function followPost(id: string, handlers: FollowHandlers = {}): Promise<WrittenPost> {
  const until = Date.now() + READ_MAX_MS + WRITE_TIMEOUT_MS * 2;
  let misses = 0;
  let told = false;
  let linked = false;
  while (Date.now() < until) {
    if (handlers.signal?.aborted) throw new Error('stopped');
    const res = await post<PostResponse>({ id }).catch(() => null);
    if (handlers.signal?.aborted) throw new Error('stopped');
    if (!res?.status) {
      misses += 1;
      if (misses >= 6) throw new Error(GENERIC);
    } else {
      misses = 0;
      if (!linked && res.url) {
        linked = true;
        handlers.onLink?.(res.url, res.note ?? '');
      }
      if (res.status === 'failed') throw new ReferencePostFailure(res.error?.trim() || GENERIC, !!res.can_use_caption);
      if (res.status === 'reading') {
        if (res.phase && PHASES.includes(res.phase)) handlers.onPhase?.(res.phase);
      } else {
        if (!told && res.analysis) {
          told = true;
          handlers.onRead?.(readOf(res));
        }
        if (res.status === 'ready' && res.result) return writtenOf(res.result, res.url ?? '', res.analysis ? readOf(res).views : null);
      }
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error('That took too long. Try again.');
}

/** The manager's runs for the company they have open: being made, ready to look at, or failed. */
export async function linkPosts(): Promise<LinkPost[]> {
  const res = await post<{ posts?: LinkPost[] }>({ list: true }).catch(() => null);
  return Array.isArray(res?.posts) ? res.posts : [];
}

/** Forgets a run: its post was saved, or the manager left it. */
export async function dismissPost(id: string): Promise<void> {
  await post({ dismiss: id }).catch(() => null);
}

/** "1.2M", "48K", "950". */
export function compactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(n);
}
