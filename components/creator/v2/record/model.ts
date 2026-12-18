// Record flow model (V2Library.jsx RecordScreen): kept clips per slot, the
// green screen picks, and the local draft that survives an app restart.
// Server drafts (recording_drafts) carry the same clips once uploaded.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { clipTexts, type Brief, type BriefClip, type GsMedia, type StText } from '../../../../lib/brief-library';
import { emptyVideoDocument, parseOverlayCrop, type Block, type MediaAsset, type Overlay, type VideoDocument } from '../../../../lib/edit-document';
import { toTextOverlay } from '../../../../lib/brief-template-doc';
import { longTextOverlay, longTextPreview } from '../../../../lib/long-text';
import { slidesDraftKey } from '../slides/model';

export type RecordMode = 'free' | 'outline' | 'guided';

export type RecordClip = {
  /** Guided: the template clip index. Free and outline: the order recorded. */
  slot: number;
  asset: MediaAsset;
  /** Green screen picture or video behind this clip, when one was picked. */
  gs: GsMedia | null;
};

export type RecordDraft = {
  clips: (RecordClip | null)[];
  gsMap: Record<number, GsMedia>;
  myText: string;
  /** True once the creator has typed in the text field, so an emptied text stays empty. */
  myTextSet?: boolean;
  /** A Long Text as the creator placed and styled it on the camera; absent while it still sits where Noni put it. */
  lt?: StText | null;
  /** Guided: the template clip in hand, or an extra clip's slot. */
  ci: number;
  /** Guided: the slots in the order they play, extra clips filmed between the template's included. Absent means the template's own order. */
  order?: number[];
  assignmentId: string | null;
};

/**
 * A guided post's slots in playing order. Slots below `n` are the template's clips; an extra clip the creator films
 * in between takes a slot from `n` up, so no clip is ever renumbered. A filmed extra the order lost (a draft read
 * back from the server) plays at the end.
 */
export function guidedOrder(d: Pick<RecordDraft, 'order' | 'clips'> | null, n: number): number[] {
  const base = d?.order?.length ? d.order.slice() : Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < n; i++) if (!base.includes(i)) base.push(i);
  (d?.clips ?? []).forEach((c, i) => {
    if (c && i >= n && !base.includes(i)) base.push(i);
  });
  return base;
}

/** "3.4s": how long one clip runs. */
export function secs(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}

/** Where a picture sits on the post: centre and width as fractions of the frame. */
export type Placement = { x: number; y: number; width: number };

/** A phone screen recording, width over height, until the file says otherwise. */
export const PHONE_ASPECT = 0.46;
/** Pictures stay above the caption and buttons TikTok and Instagram draw over the bottom of a post. */
const SAFE_BOTTOM = 0.8;
const SAFE_TOP = 0.08;
/** Under a text at the top of the frame. */
const SAFE_TOP_UNDER_TEXT = 0.28;
const SAFE_SIDE = 0.04;

/**
 * A picture or recording at its own shape, kept whole inside the part of the frame a viewer sees: it shrinks until
 * it fits between the top text and the app's caption, then moves the least it has to. One already inside stays put.
 */
export function fitPlacement(p: Placement, aspect: number, underText: boolean): Placement {
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 0.8;
  const top = underText ? SAFE_TOP_UNDER_TEXT : SAFE_TOP;
  // Height as a fraction of the 9:16 frame's height.
  const hOf = (w: number) => (w / a) * (9 / 16);
  let width = Math.min(p.width, 1 - SAFE_SIDE * 2);
  if (hOf(width) > SAFE_BOTTOM - top) width = (SAFE_BOTTOM - top) * a * (16 / 9);
  const h = hOf(width);
  const x = Math.max(SAFE_SIDE + width / 2, Math.min(1 - SAFE_SIDE - width / 2, p.x));
  const y = Math.max(top + h / 2, Math.min(SAFE_BOTTOM - h / 2, p.y));
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { x: r(x), y: r(y), width: r(width) };
}

/** The green screen picture: the middle of the frame, two fifths wide, at its own shape. */
export function gsPlacement(aspect: number): Placement {
  return fitPlacement({ x: 0.5, y: 0.5, width: 0.4 }, aspect, false);
}

/** The brief-assets path inside a library link, so a recording plays from the library instead of being copied. */
function libraryPath(src: string): string | null {
  const m = /\/object\/(?:sign|public)\/brief-assets\/([^?]+)/.exec(src);
  return m ? decodeURIComponent(m[1]) : null;
}

const KEY = (k: string) => `noni.record.${k}`;

export async function loadRecordDraft(key: string): Promise<RecordDraft | null> {
  try {
    const raw = await AsyncStorage.getItem(KEY(key));
    if (!raw) return null;
    const d = JSON.parse(raw) as RecordDraft;
    return Array.isArray(d.clips) ? d : null;
  } catch {
    return null;
  }
}

export function saveRecordDraft(key: string, d: RecordDraft): void {
  AsyncStorage.setItem(KEY(key), JSON.stringify(d)).catch(() => undefined);
}

/** When each draft was last cleared, so a camera that was open before then stops writing to it. */
const clearedAt = new Map<string, number>();

export function clearRecordDraft(key: string): void {
  clearedAt.set(key, Date.now());
  AsyncStorage.removeItem(KEY(key)).catch(() => undefined);
}

/**
 * True when the draft was cleared after `since`. A clip upload that finishes after Next or Submit would otherwise
 * write the draft back, and the next recording would open on the old clips and send them again as a new post.
 */
export function recordDraftClearedSince(key: string, since: number): boolean {
  return (clearedAt.get(key) ?? 0) >= since;
}

/** A from scratch recording is one draft per person per company, never shared across companies on one phone. */
export function freeDraftKey(companyId: string, creatorId: string): string {
  return `free:${companyId}:${creatorId}`;
}

/** "0:06" from seconds. */
export function clock(s: number): string {
  return `0:${String(Math.max(0, Math.floor(s))).padStart(2, '0')}`;
}

/** The words shown over the camera for a clip: the clip's own text document, else its on-screen line in TikTok classic. */
export function clipScreenTexts(c: BriefClip | null, override?: { text: string; seven: boolean }): StText[] {
  if (override && override.seven) return override.text.trim() ? [longTextPreview(override.text)] : [];
  if (!c) return [];
  // The clip's own text document is the whole answer, empty included: a manager who removed every text gets none.
  // Without one, only the on-screen line shows. The script is for saying, never for putting on screen.
  if (c.doc) return c.doc.texts.length ? clipTexts(c) : [];
  return c.onScreen ? clipTexts(c) : [];
}

/** Clips in playing order: a guided post's own order when it has one, else the order filmed. */
export function orderClips(clips: RecordClip[], order?: number[]): RecordClip[] {
  const at = (slot: number) => {
    const i = order ? order.indexOf(slot) : -1;
    return i < 0 ? (order ? order.length + slot : slot) : i;
  };
  return [...clips].sort((a, b) => at(a.slot) - at(b.slot));
}

/** Something <Image> or the native player can open. */
function fileUri(src: string | null | undefined): string | null {
  if (!src) return null;
  return /^(file:|ph:|assets-library:|content:|https?:|data:)/.test(src) ? src : null;
}

/**
 * The kept clips as a studio timeline for the editor: one block per clip in
 * slot order, the template's on-screen text spanning its clip, a picked green
 * screen picture in the overlay slot. Scripts per block id ride beside it.
 */
export function recordToDoc(
  clips: RecordClip[],
  brief: Brief | null,
  override?: { text: string; seven: boolean; /** The text as the creator placed it. */ st?: StText | null } | null,
  opts?: { /** Guided: the slots in playing order. */ order?: number[]; /** Width over height of a picture, by its link. */ aspect?: (src: string) => number | null },
): { doc: VideoDocument; scripts: Record<string, string> } {
  const base = emptyVideoDocument();
  const assets: MediaAsset[] = [];
  const blocks: Block[] = [];
  const overlays: Overlay[] = [];
  const scripts: Record<string, string> = {};
  let at = 0;
  const ordered = orderClips(clips, opts?.order);
  const aspectOf = (src: string | null | undefined, fallback: number) => (src ? opts?.aspect?.(src) : null) ?? fallback;
  for (const clip of ordered) {
    const ms = Math.max(300, clip.asset.durationMs ?? 1000);
    const blockId = `b-${clip.slot}-${clip.asset.id}`;
    // A Long Text clip is filmed with no mic, so its file has no sound. Unmuted, the render asks for a track that is not there and fails.
    assets.push(clip.asset);
    blocks.push({ id: blockId, layout: 'single', cells: [{ id: `cell-${blockId}`, assetId: clip.asset.id, inMs: 0, outMs: ms, speed: 1, muted: !!override?.seven, crop: null }] });
    const tc = brief?.clips?.[clip.slot] ?? null;
    if (tc?.text) scripts[blockId] = tc.text;
    // A Long Text goes to the render unwrapped and centred on its y; every other text as the camera drew it.
    const texts = override?.seven ? (override.text.trim() ? [override.st ? { ...override.st, text: override.text.trim() } : longTextOverlay(override.text)] : []) : clipScreenTexts(tc);
    for (const t of texts) overlays.push(toTextOverlay({ ...t, id: `${t.id}-${clip.slot}` }, at, at + ms));
    // A text in the top third: a picture sits under it, never on it.
    const underText = texts.some((t) => t.y < 30);
    // Screenshots and recordings the template placed on this clip: where the manager put them, at the file's own
    // shape, whole inside the part of the frame a viewer sees.
    for (const o of tc?.doc?.overlays ?? []) {
      const video = o.kind === 'video';
      const path = video ? libraryPath(o.src) : null;
      const src = video ? null : fileUri(o.src);
      if (!path && !src) continue;
      // A crop narrows the shape that is placed: the render shows that part of the file and nothing else.
      const crop = parseOverlayCrop(o.crop);
      const fileAspect = aspectOf(video ? o.poster : o.src, video ? PHONE_ASPECT : 0.8);
      // A recording carries its own shape (measured from its still), so the editor draws a wide or tablet recording as the render will.
      const media: MediaAsset = { id: `tpl-${o.id}-${clip.slot}`, kind: video ? 'video' : 'image', localUri: src, storagePath: path, durationMs: video && o.dur ? Math.round(o.dur * 1000) : null, width: video ? Math.round(fileAspect * 1000) : null, height: video ? 1000 : null };
      assets.push(media);
      const place = fitPlacement({ x: o.x / 100, y: o.y / 100, width: o.w / 100 }, crop ? (fileAspect * crop.width) / crop.height : fileAspect, underText);
      overlays.push({ kind: 'image', id: `o-${media.id}`, assetId: media.id, ...place, startMs: at, endMs: at + ms, ...(crop ? { crop } : {}) });
    }
    const gs = clip.gs;
    const uri = gs && gs.kind === 'image' ? fileUri(gs.src) : null;
    // A green screen that is a screen recording plays in the same slot, from the company's library.
    const gsPath = gs && gs.kind === 'video' ? libraryPath(gs.src) : null;
    if (gs && uri) {
      const pic: MediaAsset = { id: `gs-${blockId}`, kind: 'image', localUri: uri, storagePath: null, durationMs: null, width: null, height: null };
      assets.push(pic);
      overlays.push({ kind: 'image', id: `o-${pic.id}`, assetId: pic.id, ...gsPlacement(aspectOf(uri, 0.8)), startMs: at, endMs: at + ms });
    } else if (gs && gsPath) {
      const shape = aspectOf(gs.poster, PHONE_ASPECT);
      const rec: MediaAsset = { id: `gs-${blockId}`, kind: 'video', localUri: null, storagePath: gsPath, durationMs: gs.dur ? Math.round(gs.dur * 1000) : null, width: Math.round(shape * 1000), height: 1000 };
      assets.push(rec);
      overlays.push({ kind: 'image', id: `o-${rec.id}`, assetId: rec.id, ...gsPlacement(shape), startMs: at, endMs: at + ms });
    }
    at += ms;
  }
  // A sound the brief requires opens already applied at 0:00; talking head posts start it at 25.
  const required = brief?.audio?.mode === 'pick' && brief.audio.track ? brief.audio.track : null;
  const audio = required ? { track: required, start: 0, vol: brief?.type === 'Talking Head' ? 25 : 100, voice: 100 } : null;
  // What is said is captioned from the start, so the words are there to read and fix. A Long Text post already fills
  // the frame with words.
  return { doc: { ...base, assets, blocks, overlays, subtitles: { ...base.subtitles, enabled: !override?.seven }, ...(audio ? { audio } : {}) }, scripts };
}

/** Editor hand-off facts the camera leaves for the editor route. */
export type EditHandoff = { title: string; scripts: Record<string, string>; draftKey: string | null; soundMode?: 'none' | 'pick' | 'creator' | null; talkingHead?: boolean };

export async function loadEditHandoff(assignmentId: string): Promise<EditHandoff | null> {
  try {
    const raw = await AsyncStorage.getItem(`noni.edit.${assignmentId}`);
    return raw ? (JSON.parse(raw) as EditHandoff) : null;
  } catch {
    return null;
  }
}

export function saveEditHandoff(assignmentId: string, h: EditHandoff): Promise<void> {
  return AsyncStorage.setItem(`noni.edit.${assignmentId}`, JSON.stringify(h)).catch(() => undefined);
}

/** Local draft key for a post being resumed by id. */
export function postDraftKey(assignmentId: string): string {
  return `post:${assignmentId}`;
}

/**
 * Drop every local trace of a post: the camera draft that points at it (free,
 * brief or per post key), the editor hand-off and the slideshow draft.
 */
export async function forgetPostDrafts(assignmentId: string, libraryBriefId: string | null): Promise<void> {
  const all = await AsyncStorage.getAllKeys().catch(() => [] as readonly string[]);
  const free = all.filter((k) => k.startsWith(KEY('free:'))).map((k) => k.slice(KEY('').length));
  const keys = ['free', ...free, postDraftKey(assignmentId), ...(libraryBriefId ? [`brief:${libraryBriefId}`] : [])];
  await Promise.all(
    keys.map(async (k) => {
      const d = await loadRecordDraft(k);
      if (d && (k === postDraftKey(assignmentId) || d.assignmentId === assignmentId)) clearRecordDraft(k);
    }),
  );
  await AsyncStorage.removeItem(`noni.edit.${assignmentId}`).catch(() => undefined);
  if (libraryBriefId) await AsyncStorage.removeItem(slidesDraftKey(libraryBriefId)).catch(() => undefined);
  await AsyncStorage.removeItem(slidesDraftKey(`post:${assignmentId}`)).catch(() => undefined);
}
