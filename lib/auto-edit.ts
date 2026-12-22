// Edit my video, app side. The creator records raw takes (each one a full
// block on the timeline); the auto-edit edge function transcribes them and
// sends back the cut: kept ranges, the hook, a header per tip and when a
// feature recording should pop up. applyAutoEdit turns that into the studio
// document in one step, so undo goes back to the raw takes. The takes and
// their words ride in the document (autoEdit) so captions preview on the
// phone and adding a take later reruns the edit on every take.
//
// Auto edit in the v2 editor goes through the edit plan instead: the server
// plans the whole edit (requestEditPlan), applyEditPlan maps it onto the
// document, and the plan, what the document looked like before and what it
// looked like right after ride in autoEdit.applied. That is the one step undo
// (undoEditPlan) and, once the document is frozen into the submission, the
// record of what the creator and the manager changed after the AI edit.

import type { AudioTrack, PostAudio } from './brief-library';
import {
  addAsset,
  blockDurationMs,
  blockRanges,
  documentDurationMs,
  EDIT_DOCUMENT_VERSION,
  MAX_BLOCKS,
  MAX_OVERLAYS,
  MIN_CLIP_MS,
  MIN_OVERLAY_MS,
  newId,
  pruneAssets,
  type Block,
  type Clip,
  type ImageOverlay,
  type MediaAsset,
  type Overlay,
  type TextOverlay,
  type VideoDocument,
} from './edit-document';
import type { LibraryFeature } from './library-api';
import { CLASSIC_TEXT_COLOR } from './overlay-boxes';
import type { SupabaseClient } from '@supabase/supabase-js';
import * as Crypto from 'expo-crypto';

import { isVideoEditorAvailable, speechBounds } from '../modules/video-editor';
import { supabase } from './supabase';
import type { Json } from './types';

export type Word = { w: string; s: number; e: number };

/** What the document keeps about the last auto edit. */
export type AutoEditState = {
  v: 1;
  /** Every raw take, in record order, as it was when the edit ran. */
  takes: MediaAsset[];
  /** Words per take asset id, in that take's own clock: [word, startMs, endMs]. */
  words: Record<string, [string, number, number][]>;
  /** Take ids the edit ran on; a different set means it should run again. */
  ranFor: string | null;
  cutMs: number;
  ai: boolean;
  /** The edit plan now on the timeline; absent before one runs and after an undo. */
  applied?: AppliedEdit | null;
};

// ---- The edit plan (mirrors supabase/functions/_shared/ai/contracts.ts) ----

export type EditKeep = { asset_id: string; in_ms: number; out_ms: number; zoom: number; speed: 1 | 1.5 | 2; reason: string };
export type EditText = { role: 'hook' | 'header' | 'label' | 'cta'; text: string; start_ms: number; end_ms: number; position: 'top' | 'upper' | 'center' | 'lower' };
export type EditInsert = { media_id: string; start_ms: number; end_ms: number; layout: 'overlay' | 'split' | 'full' };
export type EditPlan = {
  keeps: EditKeep[];
  texts: EditText[];
  inserts: EditInsert[];
  captions: { enabled: boolean; position: 'center' | 'lower' };
  sound: { use_brief_track: boolean; track_volume: number; voice_volume: number };
  cut_ms: number;
  summary: string[];
  ai: boolean;
};

/** The parts of the document an edit plan rewrites. */
export type EditSnapshot = {
  assets: MediaAsset[];
  blocks: Block[];
  overlays: Overlay[];
  subtitles: VideoDocument['subtitles'];
  audio: PostAudio | null;
};

export type AppliedEdit = {
  at: string;
  /** ai_runs id of the planner call; null for the fallback. */
  runId: string | null;
  plan: EditPlan;
  /** Why the plan is the plain trim and not the model's; null when the model planned it. */
  fallbackReason: string | null;
  /** The timeline before the plan, for undo. */
  before: EditSnapshot;
  /** The timeline right after the plan. The document's own blocks and overlays are what it became. */
  result: EditSnapshot;
};

export type AutoEditReply = {
  takes: { asset_id: string; duration_ms: number; words: Word[] }[];
  blocks: { asset_id: string; in_ms: number; out_ms: number }[];
  texts: { role: 'hook' | 'header'; text: string; start_ms: number; end_ms: number }[];
  media: { feature_id: string; start_ms: number; end_ms: number }[];
  cut_ms: number;
  ai: boolean;
};

/** Where the hook and headers sit: high, so captions and the face stay clear. */
export const HEADER_Y = 0.2;
export const HEADER_SIZE = 0.052;
const CLIP_MEDIA = { x: 0.5, y: 0.5, width: 0.42 } as const;
const STILL_MEDIA = { x: 0.5, y: 0.5, width: 0.62 } as const;
const FEATURE_ASSET_PREFIX = 'feat-';
const CALL_TIMEOUT_MS = 90_000;

function isRec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseAsset(raw: unknown): MediaAsset | null {
  if (!isRec(raw) || typeof raw.id !== 'string' || (raw.kind !== 'video' && raw.kind !== 'image')) return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const s = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    id: raw.id,
    kind: raw.kind,
    localUri: s(raw.localUri),
    storagePath: s(raw.storagePath),
    durationMs: n(raw.durationMs),
    width: n(raw.width),
    height: n(raw.height),
  };
}

export function readAutoEdit(doc: Pick<VideoDocument, 'autoEdit'>): AutoEditState | null {
  const raw = doc.autoEdit;
  if (!isRec(raw) || raw.v !== 1) return null;
  const takes = Array.isArray(raw.takes) ? raw.takes.map(parseAsset).filter((a): a is MediaAsset => a !== null) : [];
  const words: AutoEditState['words'] = {};
  if (isRec(raw.words)) {
    for (const [id, list] of Object.entries(raw.words)) {
      if (!Array.isArray(list)) continue;
      words[id] = list.filter(
        (w): w is [string, number, number] => Array.isArray(w) && typeof w[0] === 'string' && typeof w[1] === 'number' && typeof w[2] === 'number',
      );
    }
  }
  return {
    v: 1,
    takes,
    words,
    ranFor: typeof raw.ranFor === 'string' ? raw.ranFor : null,
    cutMs: typeof raw.cutMs === 'number' ? raw.cutMs : 0,
    ai: raw.ai === true,
    ...(isApplied(raw.applied) ? { applied: raw.applied } : {}),
  };
}

function isSnapshot(v: unknown): v is EditSnapshot {
  return isRec(v) && Array.isArray(v.assets) && Array.isArray(v.blocks) && Array.isArray(v.overlays) && isRec(v.subtitles);
}

function isApplied(v: unknown): v is AppliedEdit {
  return isRec(v) && isRec(v.plan) && Array.isArray(v.plan.keeps) && Array.isArray(v.plan.summary) && isSnapshot(v.before) && isSnapshot(v.result);
}

function withState(doc: VideoDocument, state: AutoEditState): VideoDocument {
  return { ...doc, autoEdit: JSON.parse(JSON.stringify(state)) as Json };
}

export function isFeatureAsset(asset: Pick<MediaAsset, 'id'>): boolean {
  return asset.id.startsWith(FEATURE_ASSET_PREFIX);
}

/**
 * Every raw take in record order: the ones the last edit knew (fresh from
 * the document when it still holds them, so upload paths are current), then
 * any recorded since.
 */
export function takesOf(doc: VideoDocument): MediaAsset[] {
  const state = readAutoEdit(doc);
  const live = new Map(doc.assets.map((a) => [a.id, a]));
  // A screen recording placed over the video is not a take: it is a video asset only an overlay uses.
  const inBlock = new Set(doc.blocks.flatMap((b) => b.cells.map((c) => c.assetId)));
  const placed = new Set(doc.overlays.flatMap((o) => (o.kind === 'image' && !inBlock.has(o.assetId) ? [o.assetId] : [])));
  const known = (state?.takes ?? []).filter((t) => !placed.has(t.id)).map((t) => live.get(t.id) ?? t);
  const knownIds = new Set(known.map((t) => t.id));
  const fresh = doc.assets.filter((a) => a.kind === 'video' && !isFeatureAsset(a) && !knownIds.has(a.id) && !placed.has(a.id));
  return [...known, ...fresh];
}

export function takeKey(takes: MediaAsset[]): string {
  return takes.map((t) => t.id).join(',');
}

/** True when there are takes the current timeline was not cut from. */
export function needsAutoEdit(doc: VideoDocument): boolean {
  const takes = takesOf(doc);
  if (takes.length === 0) return false;
  return readAutoEdit(doc)?.ranFor !== takeKey(takes);
}

/** A background response fills a gap only. It must never roll back corrections or restore a deleted take. */
export function rememberWords(doc: VideoDocument, assetId: string, words: Word[]): VideoDocument {
  const state = readAutoEdit(doc);
  if (state?.words[assetId] || !doc.assets.some((a) => a.id === assetId)) return doc;
  return withState(doc, {
    v: 1,
    // Only an actual edit plan should lock the raw take list and its order.
    takes: state?.takes ?? [],
    words: { ...(state?.words ?? {}), [assetId]: words.map((w) => [w.w, w.s, w.e]) },
    ranFor: state?.ranFor ?? null,
    cutMs: state?.cutMs ?? 0,
    ai: state?.ai ?? false, applied: state?.applied ?? null,
  });
}

/** The words of some takes written over: a caption fixed in the editor, or a transcript the server already had. */
export function writeWords(doc: VideoDocument, words: AutoEditState['words']): VideoDocument {
  const state = readAutoEdit(doc);
  return withState(doc, {
    v: 1,
    takes: state?.takes ?? [],
    words: { ...(state?.words ?? {}), ...words },
    ranFor: state?.ranFor ?? null,
    cutMs: state?.cutMs ?? 0,
    ai: state?.ai ?? false,
    applied: state?.applied ?? null,
  });
}

/** Only the audible clips on the timeline need captions, once per source file. */
export function unheardTakes(doc: Pick<VideoDocument, 'autoEdit' | 'blocks' | 'assets'>): MediaAsset[] {
  const words = readAutoEdit(doc)?.words ?? {};
  const assets = new Map(doc.assets.map((a) => [a.id, a]));
  const waiting = new Set<MediaAsset>();
  for (const block of doc.blocks) {
    for (const cell of block.cells) {
      const asset = assets.get(cell.assetId);
      if (!cell.muted && asset?.kind === 'video' && !isFeatureAsset(asset) && !words[asset.id]) waiting.add(asset);
    }
  }
  return [...waiting];
}

/** Keep the timeline as it is and stop asking to auto edit these takes (Edit by hand). */
export function skipAutoEdit(doc: VideoDocument): VideoDocument {
  const takes = takesOf(doc);
  const state = readAutoEdit(doc);
  return withState(doc, { v: 1, takes, words: state?.words ?? {}, ranFor: takeKey(takes), cutMs: state?.cutMs ?? 0, ai: state?.ai ?? false, applied: state?.applied ?? null });
}

/** Ask for a fresh auto edit of the same takes (Redo). */
export function forgetAutoEdit(doc: VideoDocument): VideoDocument {
  const takes = takesOf(doc);
  const state = readAutoEdit(doc);
  return withState(doc, { v: 1, takes, words: state?.words ?? {}, ranFor: null, cutMs: state?.cutMs ?? 0, ai: state?.ai ?? false, applied: state?.applied ?? null });
}

/** A new raw take: its own full block at the end, and on the take list. */
export function addTake(doc: VideoDocument, asset: MediaAsset): VideoDocument {
  const takes = [...takesOf(doc), asset];
  const block: Block = {
    id: newId('b'),
    layout: 'single',
    cells: [
      {
        id: newId('c'),
        assetId: asset.id,
        inMs: 0,
        outMs: asset.kind === 'video' ? (asset.durationMs ?? 0) : 3000,
        speed: 1,
        muted: asset.kind === 'image',
        crop: null,
      },
    ],
  };
  const next = addAsset(doc, asset);
  const state = readAutoEdit(doc);
  return withState(
    { ...next, blocks: [...next.blocks, block] },
    { v: 1, takes, words: state?.words ?? {}, ranFor: state?.ranFor ?? null, cutMs: state?.cutMs ?? 0, ai: state?.ai ?? false, applied: state?.applied ?? null },
  );
}

/**
 * Drop the last take. Before any edit ran the timeline is just the takes, so
 * its block goes; after an edit every block cut from it goes too.
 */
export function removeLastTake(doc: VideoDocument): VideoDocument {
  const takes = takesOf(doc);
  const last = takes[takes.length - 1];
  if (!last) return doc;
  const blocks = doc.blocks.filter((b) => !b.cells.some((c) => c.assetId === last.id));
  const state = readAutoEdit(doc);
  const words = { ...(state?.words ?? {}) };
  delete words[last.id];
  return withState(
    { ...doc, blocks, assets: doc.assets.filter((a) => a.id !== last.id) },
    { v: 1, takes: takes.slice(0, -1), words, ranFor: state?.ranFor ?? null, cutMs: state?.cutMs ?? 0, ai: state?.ai ?? false, applied: state?.applied ?? null },
  );
}

/** Raw takes total length, for the camera's progress bar. */
export function takesDurationMs(doc: VideoDocument): number {
  return takesOf(doc).reduce((sum, t) => sum + (t.durationMs ?? 0), 0);
}

// ---- The call ----

export type AutoFeatureInput = { id: string; title: string; description: string; kind: 'clip' | 'still'; path: string };

/** Features the edit may pop up: only ones with media stored in our own bucket. */
export function autoFeatures(features: LibraryFeature[]): AutoFeatureInput[] {
  const out: AutoFeatureInput[] = [];
  for (const f of features) {
    const clip = f.mediaPaths?.clip ?? null;
    const still = f.mediaPaths?.still ?? null;
    const path = clip ?? still;
    if (!path) continue;
    out.push({ id: f.id, title: f.title, description: f.description, kind: clip ? 'clip' : 'still', path });
  }
  return out.slice(0, 12);
}

/**
 * The company's own screen recordings and screenshots as media the edit may show. A company can have these in its
 * media library with no product feature written for them; the edit still needs them to show the product when it is
 * named. Recordings first.
 */
export function autoLibraryMedia(rows: { id: string; kind: string; path: string | null; title: string | null; description: string | null }[]): AutoFeatureInput[] {
  const out: AutoFeatureInput[] = [];
  for (const r of rows) {
    if (!r.path || !r.title?.trim() || (r.kind !== 'recording' && r.kind !== 'screenshot')) continue;
    out.push({ id: r.id, title: r.title.trim(), description: (r.description ?? '').trim(), kind: r.kind === 'recording' ? 'clip' : 'still', path: r.path });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'clip' ? -1 : 1));
}

async function errorMessage(error: unknown): Promise<string> {
  const ctx = (error as { context?: { json?: () => Promise<unknown>; status?: number } }).context;
  const status = ctx?.status;
  const body = typeof ctx?.json === 'function' ? ((await ctx.json().catch(() => null)) as { error?: unknown; code?: unknown } | null) : null;
  if (status === 404 || body?.code === 'NOT_FOUND') return 'Auto edit is not set up on the server yet. Deploy the auto-edit function.';
  if (typeof body?.error === 'string') return body.error;
  return status ? `Auto edit failed (${status}). Try again.` : 'Auto edit failed. Try again.';
}

export async function runAutoEdit(params: {
  assignmentId: string;
  takes: MediaAsset[];
  features: AutoFeatureInput[];
  /** Words already heard per take id; those takes skip transcription on the server. */
  words?: AutoEditState['words'];
  /** 'words' only transcribes and returns, for the head start while the creator keeps recording. */
  mode?: 'words';
}): Promise<AutoEditReply> {
  const body = {
    assignment_id: params.assignmentId,
    takes: params.takes.map((t) => {
      const known = params.words?.[t.id];
      return {
        asset_id: t.id,
        storage_path: t.storagePath,
        duration_ms: t.durationMs ?? 0,
        ...(known ? { words: known.map(([w, s, e]) => ({ w, s, e })) } : {}),
      };
    }),
    features: params.features.map(({ id, title, description, kind }) => ({ id, title, description, kind })),
    ...(params.mode ? { mode: params.mode } : {}),
  };
  const { data, error } = await supabase.functions.invoke('auto-edit', { body, timeout: CALL_TIMEOUT_MS });
  if (error) throw new Error(await errorMessage(error));
  const raw = (data ?? {}) as Partial<AutoEditReply> & { error?: unknown };
  if (typeof raw.error === 'string') throw new Error(raw.error);
  const unheardRaw = (raw as { unheard?: unknown }).unheard;
  const unheardIds = new Set(Array.isArray(unheardRaw) ? unheardRaw.filter((x): x is string => typeof x === 'string') : []);
  return {
    // A take the server could not hear is left out, so it is not remembered as silent:
    // the render hears it when the post is made.
    takes: (Array.isArray(raw.takes) ? raw.takes : []).filter((t) => !unheardIds.has(t.asset_id)),
    blocks: Array.isArray(raw.blocks) ? raw.blocks : [],
    texts: Array.isArray(raw.texts) ? raw.texts : [],
    media: Array.isArray(raw.media) ? raw.media : [],
    cut_ms: typeof raw.cut_ms === 'number' ? raw.cut_ms : 0,
    ai: raw.ai === true,
  };
}

// ---- Applying it ----

function featureAsset(f: AutoFeatureInput): MediaAsset {
  return {
    id: `${FEATURE_ASSET_PREFIX}${f.id}`,
    kind: f.kind === 'clip' ? 'video' : 'image',
    localUri: null,
    storagePath: f.path,
    durationMs: null,
    width: null,
    height: null,
  };
}

/**
 * The edited timeline from the reply. Blocks are rebuilt from the takes,
 * overlays from the hook, headers and media; the creator's own manual text
 * from before is dropped, since it was timed to the raw takes.
 */
export function applyAutoEdit(
  doc: VideoDocument,
  takes: MediaAsset[],
  reply: AutoEditReply,
  features: AutoFeatureInput[],
): VideoDocument {
  const takeById = new Map(takes.map((t) => [t.id, t]));
  const blocks: Block[] = [];
  for (const b of reply.blocks) {
    const take = takeById.get(b.asset_id);
    if (!take) continue;
    const max = take.durationMs ?? b.out_ms;
    const inMs = Math.max(0, Math.min(b.in_ms, max));
    const outMs = Math.max(inMs, Math.min(b.out_ms, max));
    if (outMs - inMs < MIN_CLIP_MS) continue;
    blocks.push({
      id: newId('b'),
      layout: 'single',
      cells: [{ id: newId('c'), assetId: take.id, inMs, outMs, speed: 1, muted: false, crop: null }],
    });
  }
  // Nothing usable came back: keep every take whole.
  if (blocks.length === 0) {
    for (const take of takes) {
      blocks.push({
        id: newId('b'),
        layout: 'single',
        cells: [{ id: newId('c'), assetId: take.id, inMs: 0, outMs: take.durationMs ?? 0, speed: 1, muted: false, crop: null }],
      });
    }
  }

  const assets = new Map<string, MediaAsset>();
  for (const take of takes) assets.set(take.id, take);
  const featureById = new Map(features.map((f) => [f.id, f]));

  let next: VideoDocument = {
    version: EDIT_DOCUMENT_VERSION,
    format: 'video',
    aspect: '9:16',
    assets: [...assets.values()],
    blocks: blocks.slice(0, MAX_BLOCKS),
    overlays: [],
    gain: doc.gain,
    subtitles: { enabled: true, y: doc.subtitles.y },
  };
  const total = documentDurationMs(next);
  const clamp = (start: number, end: number) => {
    const startMs = Math.max(0, Math.min(start, total));
    return { startMs, endMs: Math.max(startMs, Math.min(end, total)) };
  };

  const overlays: Overlay[] = [];
  for (const t of reply.texts) {
    const win = clamp(t.start_ms, t.end_ms);
    if (!t.text.trim() || win.endMs - win.startMs < 200) continue;
    const overlay: TextOverlay = {
      kind: 'text',
      id: newId('o'),
      text: t.text.trim(),
      color: CLASSIC_TEXT_COLOR,
      bg: true,
      size: HEADER_SIZE,
      x: 0.5,
      y: HEADER_Y,
      width: 0.86,
      ...win,
      enter: 'pop',
    };
    overlays.push(overlay);
  }
  for (const m of reply.media) {
    const f = featureById.get(m.feature_id);
    if (!f) continue;
    const win = clamp(m.start_ms, m.end_ms);
    if (win.endMs - win.startMs < 200) continue;
    const asset = featureAsset(f);
    next = addAsset(next, asset);
    const place = f.kind === 'clip' ? CLIP_MEDIA : STILL_MEDIA;
    const overlay: ImageOverlay = { kind: 'image', id: newId('o'), assetId: asset.id, ...place, ...win, enter: 'slide' };
    overlays.push(overlay);
  }
  next = { ...next, overlays };

  const words: AutoEditState['words'] = {};
  for (const t of reply.takes) words[t.asset_id] = t.words.map((w) => [w.w, w.s, w.e]);
  return withState(next, { v: 1, takes, words, ranFor: takeKey(takes), cutMs: reply.cut_ms, ai: reply.ai });
}

// ---- The edit plan ----

export type EditPlanReply = {
  takes: AutoEditReply['takes'];
  plan: EditPlan;
  /** Existing text overlays the plan's texts take the place of. */
  replaceOverlayIds: string[];
  /** What the server corrected in the model's plan. */
  repairs: string[];
  /** Set when the model did not plan this edit: the plan is the plain trim. */
  fallbackReason: string | null;
  /** Takes the server could not listen to; they stay whole. */
  unheard: string[];
  /** The brief's sound, when the plan uses it. */
  soundTrack: AudioTrack | null;
  /** Everything the plan may insert: the features sent, plus media the server added from the company brain. */
  media: AutoFeatureInput[];
  runId: string | null;
};

/**
 * The takes an edit plan works from. After an earlier edit that is every
 * take it knew, in the same order, plus any recorded since (a take the plan
 * cut whole is still a take). Before one, the video clips in timeline order.
 */
export function timelineTakes(doc: VideoDocument): MediaAsset[] {
  const all = takesOf(doc);
  if (readAutoEdit(doc)?.takes.length) return all;
  const byId = new Map(all.map((t) => [t.id, t]));
  const out: MediaAsset[] = [];
  for (const block of doc.blocks) {
    const take = byId.get(block.cells[0]?.assetId ?? '');
    if (take && !out.includes(take)) out.push(take);
  }
  return out;
}

/** Overlays the last edit plan made that nobody has touched since; a new plan makes its own. */
function untouchedPlanOverlays(doc: VideoDocument): Set<string> {
  const applied = readAutoEdit(doc)?.applied;
  const out = new Set<string>();
  if (!applied) return out;
  const before = new Set(applied.before.overlays.map((o) => o.id));
  const made = new Map(applied.result.overlays.filter((o) => !before.has(o.id)).map((o) => [o.id, JSON.stringify(o)]));
  for (const o of doc.overlays) if (made.get(o.id) === JSON.stringify(o)) out.add(o.id);
  return out;
}

/** The brief clip each take was recorded for, from the camera's block ids (b-<slot>-<asset>). */
export function takeSlots(doc: VideoDocument): Record<string, number> {
  const out: Record<string, number> = {};
  for (const block of doc.blocks) {
    const cell = block.cells[0];
    const m = /^b-(\d+)-/.exec(block.id);
    if (cell && m && !(cell.assetId in out)) out[cell.assetId] = Number(m[1]);
  }
  return out;
}

function isPlan(v: unknown): v is EditPlan {
  return isRec(v) && Array.isArray(v.keeps) && Array.isArray(v.texts) && Array.isArray(v.inserts) && isRec(v.captions) && isRec(v.sound) && Array.isArray(v.summary);
}

/**
 * Ask the server for an edit plan of these takes. Takes with known words
 * skip transcription. Throws when the call fails or no plan comes back; a
 * plan built without the model arrives with fallbackReason set.
 */
/** After a lost request, how long the phone keeps looking for the edit the server kept. */
const RECOVER_MS = 75_000;
const RECOVER_EVERY_MS = 3000;

/**
 * Calls auto-edit. When the request dies without an answer (the app was
 * suspended, the network dropped, or the phone's wait ran out) the server may
 * still finish it and keep the reply under requestId (migration 253): the
 * phone reads it back for a while instead of failing a paid edit.
 */
async function callWithRecovery(body: Record<string, unknown>, requestId: string): Promise<Record<string, unknown>> {
  const call = supabase.functions.invoke('auto-edit', { body });
  const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), CALL_TIMEOUT_MS));
  let lost: unknown = null;
  try {
    const res = await Promise.race([call, timeout]);
    if (res !== 'timeout') {
      const { data, error } = res;
      // The server said no (a 4xx or 5xx with its reason): that is the answer.
      const answered = error && (error as { name?: string }).name === 'FunctionsHttpError';
      if (error && answered) throw new Error(await errorMessage(error));
      if (!error) {
        const raw = (data ?? {}) as Record<string, unknown>;
        if (typeof raw.error === 'string') throw new Error(raw.error);
        return raw;
      }
      lost = error;
    }
  } catch (e) {
    if (e instanceof Error && !/fetch|network|abort/i.test(e.message)) throw e;
    lost = e;
  }
  const until = Date.now() + RECOVER_MS;
  while (Date.now() < until) {
    const { data } = await (supabase as unknown as SupabaseClient)
      .from('auto_edit_replies')
      .select('reply')
      .eq('request_id', requestId)
      .maybeSingle();
    if (data && isRec(data.reply)) return data.reply;
    await new Promise((r) => setTimeout(r, RECOVER_EVERY_MS));
  }
  if (lost) console.warn('auto edit request lost', lost);
  throw new Error('Auto edit took too long. Try again.');
}

/** How long the phone may spend listening to one take's audio before the edit goes without it. */
const SPEECH_WAIT_MS = 4000;

/**
 * Where each take's speech starts and ends, measured from its audio on the
 * phone. The server trusts this over the transcriber's word times, which are
 * wrong on short takes, so silence before, after and (on builds that report
 * runs) inside the speech is cut. Takes with no file here are left out.
 */
async function takeSpeech(takes: MediaAsset[]): Promise<Record<string, { start_ms: number; end_ms: number; runs?: [number, number][] }>> {
  const out: Record<string, { start_ms: number; end_ms: number; runs?: [number, number][] }> = {};
  if (!isVideoEditorAvailable()) return out;
  await Promise.all(
    takes.map(async (t) => {
      if (!t.localUri) return;
      try {
        const b = await Promise.race([speechBounds(t.localUri), new Promise<null>((r) => setTimeout(() => r(null), SPEECH_WAIT_MS))]);
        if (!b || !(b.endMs > b.startMs)) return;
        // The whole take back means nothing was found: no help.
        if (b.startMs <= 0 && b.endMs >= b.durationMs - 1 && !b.runs?.length) return;
        out[t.id] = { start_ms: Math.round(b.startMs), end_ms: Math.round(b.endMs), ...(b.runs?.length ? { runs: b.runs.slice(0, 400) } : {}) };
      } catch {
        /* The edit goes on with the word times alone. */
      }
    }),
  );
  return out;
}

export async function requestEditPlan(params: {
  assignmentId: string;
  doc: VideoDocument;
  takes: MediaAsset[];
  features: AutoFeatureInput[];
}): Promise<EditPlanReply> {
  const known = readAutoEdit(params.doc)?.words ?? {};
  const speech = await takeSpeech(params.takes);
  const slots = takeSlots(params.doc);
  const stale = untouchedPlanOverlays(params.doc);
  const body = {
    assignment_id: params.assignmentId,
    takes: params.takes.map((t) => ({
      asset_id: t.id,
      storage_path: t.storagePath,
      duration_ms: t.durationMs ?? 0,
      ...(t.id in slots ? { slot: slots[t.id] } : {}),
      ...(known[t.id] ? { words: known[t.id].map(([w, s, e]) => ({ w, s, e })) } : {}),
      ...(speech[t.id] ? { speech: speech[t.id] } : {}),
    })),
    features: params.features.map(({ id, title, description, kind }) => ({ id, title, description, kind })),
    overlays: params.doc.overlays.flatMap((o) => (o.kind === 'text' && o.text.trim() && !stale.has(o.id) ? [{ id: o.id, text: o.text, start_ms: o.startMs, end_ms: o.endMs, y: o.y }] : [])),
  };
  const requestId = Crypto.randomUUID();
  const raw = await callWithRecovery({ ...body, request_id: requestId }, requestId);
  if (!isPlan(raw.plan)) throw new Error('Auto edit is not set up on the server yet. Deploy the auto-edit function.');
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const track = isRec(raw.sound_track) && typeof raw.sound_track.id === 'string' && typeof raw.sound_track.title === 'string' ? (raw.sound_track as unknown as AudioTrack) : null;
  return {
    takes: Array.isArray(raw.takes) ? (raw.takes as AutoEditReply['takes']) : [],
    plan: raw.plan,
    replaceOverlayIds: strings(raw.replace_overlay_ids),
    repairs: strings(raw.repairs),
    fallbackReason: typeof raw.fallback_reason === 'string' ? raw.fallback_reason : null,
    unheard: strings(raw.unheard),
    soundTrack: track,
    media: [
      ...params.features,
      ...(Array.isArray(raw.media_assets) ? raw.media_assets : []).flatMap((m): AutoFeatureInput[] =>
        isRec(m) && typeof m.id === 'string' && typeof m.path === 'string' && !params.features.some((f) => f.id === m.id)
          ? [{ id: m.id, title: typeof m.title === 'string' ? m.title : '', description: '', kind: m.kind === 'clip' ? 'clip' : 'still', path: m.path }]
          : [],
      ),
    ],
    runId: typeof raw.run_id === 'string' ? raw.run_id : null,
  };
}

/** Where plan text sits: inside the safe box, clear of the top bar, the buttons and the caption block. */
export const TEXT_ZONE_Y: Record<EditText['position'], number> = { top: 0.17, upper: 0.27, center: 0.45, lower: 0.62 };
/** Captions: low but above the bottom quarter, or just under the middle when text needs the lower zone. */
export const CAPTION_ZONE_Y: Record<EditPlan['captions']['position'], number> = { lower: 0.7, center: 0.56 };
const TEXT_LOOK: Record<EditText['role'], { size: number; bg: boolean }> = {
  hook: { size: 0.058, bg: true },
  header: { size: HEADER_SIZE, bg: true },
  label: { size: 0.044, bg: false },
  cta: { size: HEADER_SIZE, bg: true },
};
const TEXT_WIDTH = 0.8;
/** A floating insert sits below the face; a full one covers the frame width. */
const INSERT_PLACE = {
  overlay: { clip: { x: 0.5, y: 0.6, width: 0.42 }, still: { x: 0.5, y: 0.6, width: 0.6 } },
  full: { clip: { x: 0.5, y: 0.5, width: 0.92 }, still: { x: 0.5, y: 0.5, width: 0.92 } },
} as const;
const PRESERVED_MIN_MS = 1500;
const PLAN_SPEEDS = [1, 1.5, 2] as const;

export type EditPlanExtras = {
  /** Product media the plan may insert, with storage paths. */
  media?: AutoFeatureInput[];
  replaceOverlayIds?: string[];
  soundTrack?: AudioTrack | null;
  /** Words the server heard, per take. */
  words?: AutoEditReply['takes'];
  /** Takes the server could not listen to; not remembered as silent. */
  unheard?: string[];
  fallbackReason?: string | null;
  runId?: string | null;
};

function snapshot(doc: VideoDocument): EditSnapshot {
  return { assets: doc.assets, blocks: doc.blocks, overlays: doc.overlays, subtitles: doc.subtitles, audio: doc.audio ?? null };
}

/** Split the block under an output time in two, unless either half would be too short to show. */
function cutAt(blocks: Block[], ms: number): Block[] {
  let cursor = 0;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const dur = blockDurationMs(block);
    const offset = ms - cursor;
    if (offset > 0 && offset < dur) {
      const cell = block.cells[0];
      if (block.layout !== 'single' || offset < MIN_CLIP_MS || dur - offset < MIN_CLIP_MS) return blocks;
      const mid = cell.inMs + Math.round(offset * cell.speed);
      const head: Block = { id: newId('b'), layout: 'single', cells: [{ ...cell, id: newId('c'), outMs: mid }] };
      const tail: Block = { id: newId('b'), layout: 'single', cells: [{ ...cell, id: newId('c'), inMs: mid }] };
      return [...blocks.slice(0, i), head, tail, ...blocks.slice(i + 1)];
    }
    cursor += dur;
  }
  return blocks;
}

/** An output time on one timeline as the same source moment on another, or the nearest kept moment after (start) or before (end) it. */
function remapMs(from: VideoDocument, to: Block[], ms: number, edge: 'start' | 'end'): number | null {
  const ranges = blockRanges(from);
  const hit = ranges.find((r) => ms >= r.startMs && ms < r.endMs) ?? (edge === 'end' ? ranges[ranges.length - 1] : undefined);
  const cell = hit?.block.cells[0];
  if (!hit || !cell) return null;
  const src = cell.inMs + Math.min(ms - hit.startMs, hit.endMs - hit.startMs) * cell.speed;
  let cursor = 0;
  let before: number | null = null;
  let after: number | null = null;
  for (const block of to) {
    const dur = blockDurationMs(block);
    const c = block.cells[0];
    if (c.assetId === cell.assetId) {
      if (src >= c.inMs && src <= c.outMs) return Math.round(cursor + Math.min(dur, (src - c.inMs) / c.speed));
      if (c.inMs > src && (after === null || cursor < after)) after = cursor;
      if (c.outMs < src) before = cursor + dur;
    }
    cursor += dur;
  }
  return edge === 'start' ? (after ?? before) : (before ?? after);
}

/**
 * The edit plan as the studio document. Blocks are rebuilt from the kept
 * ranges (punch-ins as a static crop, speed per clip), a split insert becomes
 * a two cell block, other inserts and the texts become overlays, captions
 * and the brief's sound follow the plan. Overlays already on the video stay,
 * moved to the same spoken moment on the new timeline, unless the plan
 * replaces them. The takes, the plan, and the timeline before and after ride
 * in autoEdit, so the edit undoes in one step and the submission records what
 * changed afterwards. A plan with nothing usable leaves the document as it is.
 */
export function applyEditPlan(doc: VideoDocument, plan: EditPlan, takes: MediaAsset[], extras: EditPlanExtras = {}): VideoDocument {
  const takeById = new Map(takes.map((t) => [t.id, t]));
  let blocks: Block[] = [];
  for (const k of plan.keeps) {
    const take = takeById.get(k.asset_id);
    if (!take) continue;
    const max = take.durationMs || k.out_ms;
    const inMs = Math.max(0, Math.min(Math.round(k.in_ms), max));
    const outMs = Math.max(inMs, Math.min(Math.round(k.out_ms), max));
    const speed = PLAN_SPEEDS.find((s) => s === k.speed) ?? 1;
    if ((outMs - inMs) / speed < MIN_CLIP_MS) continue;
    const scale = Math.max(1, Math.min(1.3, Number.isFinite(k.zoom) ? k.zoom : 1));
    blocks.push({
      id: newId('b'),
      layout: 'single',
      cells: [{ id: newId('c'), assetId: take.id, inMs, outMs, speed, muted: false, crop: scale > 1 ? { scale, x: 0, y: 0 } : null }],
    });
  }
  blocks = blocks.slice(0, MAX_BLOCKS);
  if (blocks.length === 0) return doc;
  const total = blocks.reduce((sum, b) => sum + blockDurationMs(b), 0);
  const win = (start: number, end: number) => {
    const startMs = Math.max(0, Math.min(Math.round(start), total));
    return { startMs, endMs: Math.max(startMs, Math.min(Math.round(end), total)) };
  };

  // Product media: a split goes into the blocks, the rest float over them.
  const mediaById = new Map((extras.media ?? []).map((m) => [m.id, m]));
  const assets = new Map<string, MediaAsset>();
  for (const take of takes) if (blocks.some((b) => b.cells[0].assetId === take.id)) assets.set(take.id, take);
  const mediaOverlays: ImageOverlay[] = [];
  for (const m of plan.inserts) {
    const media = mediaById.get(m.media_id);
    if (!media) continue;
    const w = win(m.start_ms, m.end_ms);
    if (w.endMs - w.startMs < MIN_OVERLAY_MS) continue;
    const asset = featureAsset(media);
    let placed = false;
    // A split needs a picture, which can stay up for any length; a recording of unknown length could run out.
    if (m.layout === 'split' && media.kind === 'still') {
      const cut = cutAt(cutAt(blocks, w.startMs), w.endMs);
      if (cut.length <= MAX_BLOCKS) {
        let cursor = 0;
        blocks = cut.map((block) => {
          const dur = blockDurationMs(block);
          const mid = cursor + dur / 2;
          cursor += dur;
          if (block.layout !== 'single' || mid < w.startMs || mid >= w.endMs) return block;
          placed = true;
          const face = block.cells[0];
          const picture: Clip = { id: newId('c'), assetId: asset.id, inMs: 0, outMs: Math.max(MIN_CLIP_MS, Math.round((face.outMs - face.inMs) / face.speed)), speed: 1, muted: true, crop: null };
          return { ...block, layout: 'split_v' as const, cells: [face, picture] };
        });
      }
    }
    if (!placed) {
      const place = INSERT_PLACE[m.layout === 'full' ? 'full' : 'overlay'][media.kind];
      mediaOverlays.push({ kind: 'image', id: newId('o'), assetId: asset.id, ...place, ...w, enter: 'slide' });
    }
    assets.set(asset.id, asset);
  }

  // What was already on the video stays on the moment it was placed on.
  const prior = readAutoEdit(doc);
  const drop = new Set([...(extras.replaceOverlayIds ?? []), ...untouchedPlanOverlays(doc)]);
  const beforeTotal = documentDurationMs(doc);
  const kept: Overlay[] = [];
  for (const o of doc.overlays) {
    if (drop.has(o.id)) continue;
    const whole = o.startMs <= 0 && o.endMs >= beforeTotal;
    const startMs = whole ? 0 : remapMs(doc, blocks, o.startMs, 'start');
    const last = whole ? total : remapMs(doc, blocks, Math.max(o.startMs, o.endMs - 1), 'end');
    if (startMs === null || last === null) continue;
    let endMs = Math.min(total, whole ? last : last + 1);
    if (endMs - startMs < PRESERVED_MIN_MS) endMs = Math.min(total, startMs + Math.min(PRESERVED_MIN_MS, o.endMs - o.startMs));
    if (endMs - startMs < MIN_OVERLAY_MS) continue;
    kept.push({ ...o, startMs, endMs });
    if (o.kind === 'image') {
      const asset = doc.assets.find((a) => a.id === o.assetId);
      if (asset) assets.set(asset.id, asset);
    }
  }

  // New text looks like the text the post already has (a guided post's own title and headers), so one video never
  // carries two formats, and it stays up for the whole clip it is put on: every piece cut from that take.
  const own = kept.find((o): o is TextOverlay => o.kind === 'text');
  const spans: { takeId: string; startMs: number; endMs: number }[] = [];
  let at = 0;
  for (const b of blocks) {
    const endMs = at + blockDurationMs(b);
    const takeId = b.cells[0].assetId;
    const last = spans[spans.length - 1];
    if (last && last.takeId === takeId) last.endMs = endMs;
    else spans.push({ takeId, startMs: at, endMs });
    at = endMs;
  }
  const texts: TextOverlay[] = [];
  const taken = (w: { startMs: number; endMs: number }) => [...kept, ...texts].some((o) => o.kind === 'text' && o.startMs < w.endMs && o.endMs > w.startMs);
  for (const t of plan.texts) {
    const asked = win(t.start_ms, t.end_ms);
    if (!t.text.trim() || asked.endMs - asked.startMs < MIN_OVERLAY_MS) continue;
    const clip = spans.find((r) => asked.startMs >= r.startMs && asked.startMs < r.endMs);
    const whole = clip ? { startMs: clip.startMs, endMs: clip.endMs } : asked;
    // A clip that already has text keeps the moment the plan asked for, so two texts are never up together for long.
    const w = taken(whole) ? asked : whole;
    const look = TEXT_LOOK[t.role] ?? TEXT_LOOK.header;
    texts.push({
      kind: 'text',
      id: newId('o'),
      text: t.text.trim(),
      color: own?.color ?? CLASSIC_TEXT_COLOR,
      bg: own ? own.bg : look.bg,
      size: own?.size ?? look.size,
      x: 0.5,
      y: own && !taken(w) ? own.y : (TEXT_ZONE_Y[t.position] ?? TEXT_ZONE_Y.upper),
      width: own?.width ?? TEXT_WIDTH,
      ...w,
    });
  }

  // The brief's sound goes under the voice; a sound the creator picked themselves is left alone.
  let audio: PostAudio | null = doc.audio ?? null;
  const track = extras.soundTrack ?? null;
  if (plan.sound.use_brief_track && track && (!audio || audio.track.id === track.id)) {
    audio = { track: audio?.track ?? track, start: audio?.start ?? 0, vol: Math.max(0, Math.min(100, Math.round(plan.sound.track_volume))), voice: Math.max(0, Math.min(100, Math.round(plan.sound.voice_volume))) };
  }

  const { audio: _was, ...rest } = doc;
  const next: VideoDocument = pruneAssets({
    ...rest,
    version: EDIT_DOCUMENT_VERSION,
    assets: [...assets.values()],
    blocks,
    overlays: [...kept, ...texts, ...mediaOverlays].slice(0, MAX_OVERLAYS),
    subtitles: { enabled: plan.captions.enabled, y: CAPTION_ZONE_Y[plan.captions.position] ?? CAPTION_ZONE_Y.lower },
    ...(audio ? { audio } : {}),
  });

  const words: AutoEditState['words'] = { ...(prior?.words ?? {}) };
  const unheard = new Set(extras.unheard ?? []);
  for (const t of extras.words ?? []) {
    if (unheard.has(t.asset_id)) continue;
    // Auto edit can refine the timing but cannot replace words corrected while it was running.
    const current = words[t.asset_id];
    if (current && (current.length !== t.words.length || current.some(([w], i) => t.words[i].w !== w))) continue;
    words[t.asset_id] = t.words.map((w) => [w.w, w.s, w.e]);
  }
  return withState(next, {
    v: 1,
    takes,
    words,
    ranFor: takeKey(takes),
    cutMs: plan.cut_ms,
    ai: plan.ai,
    applied: {
      at: new Date().toISOString(),
      runId: extras.runId ?? null,
      plan,
      fallbackReason: extras.fallbackReason ?? null,
      before: snapshot(doc),
      result: snapshot(next),
    },
  });
}

/** The edit plan on this timeline, if one was applied and not undone. */
export function appliedEdit(doc: VideoDocument): AppliedEdit | null {
  return readAutoEdit(doc)?.applied ?? null;
}

/** Back to the timeline as it was before the edit plan. The words heard are kept. */
export function undoEditPlan(doc: VideoDocument): VideoDocument {
  const state = readAutoEdit(doc);
  const applied = state?.applied;
  if (!state || !applied) return doc;
  const { audio: _was, ...rest } = doc;
  const { before } = applied;
  const restored: VideoDocument = {
    ...rest,
    assets: before.assets,
    blocks: before.blocks,
    overlays: before.overlays,
    subtitles: before.subtitles,
    ...(before.audio ? { audio: before.audio } : {}),
  };
  return withState(restored, { v: 1, takes: state.takes, words: state.words, ranFor: null, cutMs: 0, ai: false, applied: null });
}

/**
 * What changed on the timeline since the edit plan was applied: the learning
 * signal a later job reads from submissions.edit_document. Null when no plan
 * is on the document.
 */
export function editPlanDelta(doc: VideoDocument): {
  ai: boolean;
  blocksChanged: boolean;
  textsRemoved: number;
  textsEdited: number;
  textsAdded: number;
  captionsChanged: boolean;
  soundChanged: boolean;
} | null {
  const applied = appliedEdit(doc);
  if (!applied) return null;
  const mix = (a: PostAudio | null) => (a ? `${a.track.id}/${a.start}/${a.vol}/${a.voice}` : '');
  const sig = (blocks: Block[]) => blocks.map((b) => `${b.layout}:${b.cells.map((c) => `${c.assetId}/${c.inMs}/${c.outMs}/${c.speed}/${c.crop?.scale ?? 1}`).join('+')}`).join('|');
  const was = new Map(applied.result.overlays.flatMap((o) => (o.kind === 'text' ? [[o.id, o] as const] : [])));
  const now = new Map(doc.overlays.flatMap((o) => (o.kind === 'text' ? [[o.id, o] as const] : [])));
  let removed = 0;
  let edited = 0;
  for (const [id, o] of was) {
    const cur = now.get(id);
    if (!cur) removed += 1;
    else if (cur.text !== o.text || cur.startMs !== o.startMs || cur.endMs !== o.endMs || cur.y !== o.y) edited += 1;
  }
  return {
    ai: applied.plan.ai,
    blocksChanged: sig(doc.blocks) !== sig(applied.result.blocks),
    textsRemoved: removed,
    textsEdited: edited,
    textsAdded: [...now.keys()].filter((id) => !was.has(id)).length,
    captionsChanged: doc.subtitles.enabled !== applied.result.subtitles.enabled || doc.subtitles.y !== applied.result.subtitles.y,
    soundChanged: mix(doc.audio ?? null) !== mix(applied.result.audio),
  };
}

/**
 * Tells the brain how the creator's final cut differs from the edit plan
 * (brain-signal stores it as a raw learning signal). Sent once the post has
 * gone out. Fire and forget: it never blocks or breaks a send, and a document
 * with no plan on it sends nothing.
 */
export function logEditPlanDelta(assignmentId: string, doc: VideoDocument): void {
  const delta = editPlanDelta(doc);
  if (!delta) return;
  void supabase.functions
    .invoke('brain-signal', { body: { signal: 'edit_plan', assignment_id: assignmentId, delta }, timeout: 20_000 })
    .then(({ error }) => {
      if (error) console.warn('edit plan signal not saved', error.message);
    })
    .catch(() => undefined);
}

// ---- Captions preview ----

type CaptionWord = Word & { assetId: string; index: number };
export type CaptionLine = { text: string; startMs: number; endMs: number; words: CaptionWord[] };

/** Longest caption chunk, the render's SUBTITLE_MAX_CHARS (renderTimeline.ts). */
export const CAPTION_MAX_CHARS = 48;
const CAPTION_PAUSE_MS = 600;
const CAPTION_MIN_MS = 600;

/** Words on the output clock, through every trim and speed (mirrors the render's outputWords). */
export function outputWords(doc: Pick<VideoDocument, 'autoEdit' | 'blocks'>): CaptionWord[] {
  const state = readAutoEdit(doc);
  if (!state) return [];
  const out: CaptionWord[] = [];
  let cursor = 0;
  for (const block of doc.blocks) {
    const blockMs = blockDurationMs(block);
    for (const cell of block.cells) {
      if (cell.muted) continue;
      const list = state.words[cell.assetId];
      if (!list) continue;
      const end = cell.inMs + blockMs * cell.speed;
      for (const [index, [w, s, e]] of list.entries()) {
        // A word belongs to the side of a cut its middle is on (the render's rule), so a split never shows it twice.
        const mid = (s + e) / 2;
        if (mid < cell.inMs || mid >= end) continue;
        out.push({ assetId: cell.assetId, index, w, s: Math.round(cursor + Math.max(0, (s - cell.inMs) / cell.speed)), e: Math.round(cursor + Math.min(blockMs, (e - cell.inMs) / cell.speed)) });
      }
    }
    cursor += blockMs;
  }
  return out.sort((a, b) => a.s - b.s);
}

/** Short caption lines: break on sentence ends, long pauses and length. */
export function captionLines(words: CaptionWord[]): CaptionLine[] {
  const lines: CaptionLine[] = [];
  let group: CaptionWord[] = [];
  let chars = 0;
  const flush = () => {
    if (group.length) {
      const startMs = group[0].s;
      lines.push({ words: group, text: group.map((w) => w.w).join(' '), startMs, endMs: Math.max(group[group.length - 1].e, startMs + CAPTION_MIN_MS) });
    }
    group = [];
    chars = 0;
  };
  for (const word of words) {
    const prev = group[group.length - 1];
    if (prev && (chars + 1 + word.w.length > CAPTION_MAX_CHARS || word.s - prev.e > CAPTION_PAUSE_MS)) flush();
    group.push(word);
    chars += (group.length > 1 ? 1 : 0) + word.w.length;
    if (/[.?!]["')\]]*$/.test(word.w)) flush();
  }
  flush();
  // Overlaps are cut, and a line holds until the next one in running speech so captions never blink off between two lines.
  for (let i = 0; i < lines.length - 1; i++) if (lines[i + 1].startMs - lines[i].endMs < CAPTION_PAUSE_MS) lines[i].endMs = lines[i + 1].startMs;
  return lines;
}

export function captionAt(lines: CaptionLine[], ms: number): CaptionLine | null {
  const line = nearbyCaption(lines, ms);
  return line && ms >= line.startMs && ms < line.endMs ? line : null;
}

/** The line on screen, or the next one in a pause. After speech ends, keep the last one in reach. */
export function nearbyCaption(lines: CaptionLine[], ms: number): CaptionLine | null {
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].endMs <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lines[Math.min(lo, lines.length - 1)] ?? null;
}

/** Edit the source transcript the renderer already uses. A line can straddle cuts and even two different takes.
 * Keep the exact times of untouched words. Insertions share the time of the adjacent word. */
export function correctCaption(doc: VideoDocument, line: CaptionLine, text: string): VideoDocument {
  const next = text.trim().split(/\s+/).filter(Boolean);
  const old = line.words;
  if (!old.length || next.join(' ') === line.text) return doc;
  const state = readAutoEdit(doc);
  if (!state) return doc;
  let start = 0;
  while (start < old.length && old[start].w === next[start]) start++;
  let end = old.length;
  let to = next.length;
  while (end > start && to > start && old[end - 1].w === next[to - 1]) { end--; to--; }
  if (start === end) {
    if (start > 0) start--;
    else { end++; to++; }
  }
  // Address the old source indices before applying any insertions or removals.
  const edits = new Map<string, Map<number, string[]>>();
  for (let i = start; i < end; i++) {
    const { assetId, index, w } = old[i];
    if (state.words[assetId]?.[index]?.[0] !== w) return doc;
    const byIndex = edits.get(assetId) ?? new Map<number, string[]>();
    const at = (n: number) => start + Math.round(((n - start) * (to - start)) / (end - start));
    byIndex.set(index, next.slice(at(i), at(i + 1)));
    edits.set(assetId, byIndex);
  }
  for (const [id, byIndex] of edits) {
    state.words[id] = state.words[id].flatMap((word, index) => {
      const parts = byIndex.get(index);
      if (!parts) return [word];
      const [, s, e] = word;
      const at = (i: number) => s + Math.round(((e - s) * i) / parts.length);
      return parts.map((w, i): [string, number, number] => [w, at(i), at(i + 1)]);
    });
  }
  return withState(doc, state);
}
