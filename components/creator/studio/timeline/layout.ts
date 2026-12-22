// Timeline geometry with no React in it: where every lane, clip and overlay
// bar sits, what a touch at a point lands on, and the small bits of maths the
// gestures share (snapping, reorder slots). x is content x: 0 is time 0.
import {
  assetById,
  blockRanges,
  documentDurationMs,
  MIN_OVERLAY_MS,
  type Overlay,
  type VideoDocument,
} from '../../../../lib/edit-document';
import type { StudioSelection } from '../../../../lib/studio-store';

export const RULER_H = 18;
export const OVERLAY_TOP = RULER_H + 4;
export const OVERLAY_AREA_H = 88;
export const CLIP_TOP = OVERLAY_TOP + OVERLAY_AREA_H + 6;
export const CLIP_H = 52;
export const AUDIO_TOP = CLIP_TOP + CLIP_H + 6;
export const AUDIO_H = 24;
export const TIMELINE_H = AUDIO_TOP + AUDIO_H;
export const CAPTION_H = AUDIO_H;

/** The lanes under the clips: captions first, then the sound. With one of them it takes the one slot there is. */
export function lanesUnder(captions: boolean, audio: boolean): { captionTop: number; audioTop: number; height: number } {
  const step = captions && audio ? CAPTION_H + 6 : 0;
  return { captionTop: AUDIO_TOP, audioTop: AUDIO_TOP + step, height: TIMELINE_H + step };
}

export const CLIP_RADIUS = 8;
/** Half the gap drawn between two clips; time stays linear, each clip is inset by this. */
export const CLIP_INSET = 1;
export const CELL_GAP = 2;
/** Trim handle: what is drawn, and how far a touch may land outside or inside the edge. */
export const HANDLE_W = 16;
export const HANDLE_REACH_OUT = 30;
export const HANDLE_REACH_IN = 14;
export const BAR_HANDLE_W = 12;
export const BAR_REACH_OUT = 22;
export const BAR_REACH_IN = 12;
/** Even a 200 ms piece at the widest time scale fits before its neighbour. */
export const MIN_BAR_W = 4;
export const ADD_W = 44;
export const ADD_GAP = 8;
/** Extra touch room above and below a lane. */
export const LANE_SLOP = 6;

export const TILE_W = 48;
export const TILE_GAP = 6;
export const TILE_PITCH = TILE_W + TILE_GAP;

export type ClipBox = {
  blockId: string;
  index: number;
  x: number;
  width: number;
  cells: number;
  startMs: number;
  endMs: number;
};

export type BarBox = {
  overlayId: string;
  kind: Overlay['kind'];
  x: number;
  width: number;
  /** Top inside the timeline. */
  y: number;
  height: number;
  startMs: number;
  endMs: number;
};

export type TimelineModel = {
  totalMs: number;
  totalPx: number;
  clips: ClipBox[];
  bars: BarBox[];
  rows: number;
  /** Left edge of the add tile. */
  addX: number;
};

/** Greedy row packing so bars that overlap in time never draw on top of each other. */
export function packRows(overlays: readonly Overlay[]): Map<string, number> {
  // First fit in the order they were added, so a bar keeps its row while another is dragged past it.
  const taken: { startMs: number; endMs: number }[][] = [];
  const rows = new Map<string, number>();
  for (const overlay of overlays) {
    let row = taken.findIndex((r) => r.every((x) => overlay.endMs <= x.startMs || overlay.startMs >= x.endMs));
    if (row < 0) row = taken.push([]) - 1;
    taken[row].push(overlay);
    rows.set(overlay.id, row);
  }
  return rows;
}

/** Give one or two rows a full touch target, then share the available height. */
export function rowMetrics(rows: number): { height: number; gap: number } {
  if (rows <= 1) return { height: 44, gap: 4 };
  const gap = rows <= 3 ? 4 : rows <= 8 ? 2 : rows <= 16 ? 1 : 0;
  return { height: (OVERLAY_AREA_H - (rows - 1) * gap) / rows, gap };
}

export function buildModel(doc: VideoDocument, msPerPx: number): TimelineModel {
  const totalMs = documentDurationMs(doc);
  const totalPx = totalMs / msPerPx;
  const clips: ClipBox[] = blockRanges(doc).map((r, index) => ({
    blockId: r.block.id,
    index,
    x: r.startMs / msPerPx,
    width: (r.endMs - r.startMs) / msPerPx,
    cells: r.block.cells.length,
    startMs: r.startMs,
    endMs: r.endMs,
  }));
  const packed = packRows(doc.overlays);
  const rows = doc.overlays.length === 0 ? 0 : Math.max(...packed.values()) + 1;
  const { height, gap } = rowMetrics(rows);
  // Row 0 sits right above the clips; later rows stack upward.
  const bottom = OVERLAY_TOP + OVERLAY_AREA_H;
  const bars: BarBox[] = doc.overlays.map((o) => {
    const row = packed.get(o.id) ?? 0;
    return {
      overlayId: o.id,
      kind: o.kind,
      x: o.startMs / msPerPx,
      width: Math.max(MIN_BAR_W, (o.endMs - o.startMs) / msPerPx),
      y: bottom - height - row * (height + gap),
      height,
      startMs: o.startMs,
      endMs: o.endMs,
    };
  });
  return { totalMs, totalPx, clips, bars, rows, addX: totalPx + ADD_GAP };
}

export type Hit =
  | { kind: 'none' }
  | { kind: 'clip'; blockId: string; cellIndex: number; index: number }
  | { kind: 'overlay'; overlayId: string }
  | { kind: 'add' }
  | { kind: 'audio' }
  | { kind: 'caption'; ms: number };

/** What a tap at (x, y) lands on. Bars win over the gap between rows; the later (upper) bar wins a tie. */
export function hitTest(model: TimelineModel, x: number, y: number, lanes: { add: boolean; audio: boolean; captions?: boolean }): Hit {
  if (y >= CLIP_TOP - LANE_SLOP && y <= CLIP_TOP + CLIP_H + LANE_SLOP) {
    if (lanes.add && x >= model.addX - 4 && x <= model.addX + ADD_W + 8) return { kind: 'add' };
    const clip = model.clips.find((c) => x >= c.x && x < c.x + c.width);
    if (clip) {
      const cellIndex = clip.cells > 1 && y > CLIP_TOP + CLIP_H / 2 ? 1 : 0;
      return { kind: 'clip', blockId: clip.blockId, cellIndex, index: clip.index };
    }
    return { kind: 'none' };
  }
  if (y >= OVERLAY_TOP - LANE_SLOP && y < CLIP_TOP - LANE_SLOP) {
    let best: BarBox | null = null;
    let bestGap = Number.POSITIVE_INFINITY;
    for (const bar of model.bars) {
      if (x < bar.x - 4 || x > bar.x + bar.width + 4) continue;
      const gap = y < bar.y ? bar.y - y : y > bar.y + bar.height ? y - (bar.y + bar.height) : 0;
      const dx = Math.max(0, bar.x - x, x - (bar.x + bar.width));
      const distance = gap + dx;
      if (gap <= LANE_SLOP && distance <= bestGap) {
        best = bar;
        bestGap = distance;
      }
    }
    return best ? { kind: 'overlay', overlayId: best.overlayId } : { kind: 'none' };
  }
  const under = lanesUnder(!!lanes.captions, lanes.audio);
  if (lanes.captions && y >= under.captionTop - LANE_SLOP / 2 && y <= under.captionTop + CAPTION_H + LANE_SLOP / 2) {
    if (x < -8 || x > Math.max(model.totalPx, 120) + 8) return { kind: 'none' };
    return { kind: 'caption', ms: model.totalPx > 0 ? Math.max(0, Math.min(model.totalMs, (x / model.totalPx) * model.totalMs)) : 0 };
  }
  if (lanes.audio && y >= under.audioTop - LANE_SLOP && y <= under.audioTop + AUDIO_H + LANE_SLOP) {
    if (x >= -8 && x <= Math.max(model.totalPx, 120) + 8) return { kind: 'audio' };
  }
  return { kind: 'none' };
}

/** The selected thing's box, for the gesture that decides between a trim, a move and a scrub at touch down. */
export type SelectedBox = { kind: 'none' | 'clip' | 'overlay'; x0: number; x1: number; y0: number; y1: number };

export const NO_BOX: SelectedBox = { kind: 'none', x0: 0, x1: 0, y0: 0, y1: 0 };

export function selectedBox(model: TimelineModel, selection: StudioSelection | null): SelectedBox {
  if (selection?.kind === 'block') {
    const clip = model.clips.find((c) => c.blockId === selection.blockId);
    if (!clip) return NO_BOX;
    return { kind: 'clip', x0: clip.x, x1: clip.x + clip.width, y0: CLIP_TOP, y1: CLIP_TOP + CLIP_H };
  }
  if (selection?.kind === 'overlay') {
    const bar = model.bars.find((b) => b.overlayId === selection.overlayId);
    if (!bar) return NO_BOX;
    return { kind: 'overlay', x0: bar.x, x1: bar.x + bar.width, y0: bar.y, y1: bar.y + bar.height };
  }
  return NO_BOX;
}

export type Grab = 'none' | 'start' | 'end' | 'body';

/**
 * Which part of a selected box a touch at x takes: an edge handle (reaching
 * `out` past the edge and at most `inside` into it, never more than a third
 * of a narrow box), or the body. Between two handles the nearer edge wins.
 */
export function grabAt(x: number, x0: number, x1: number, out: number, inside: number): Grab {
  'worklet';
  const reachIn = Math.min(inside, Math.max(0, (x1 - x0) / 3));
  const onStart = x >= x0 - out && x <= x0 + reachIn;
  const onEnd = x <= x1 + out && x >= x1 - reachIn;
  if (onStart && onEnd) return Math.abs(x - x0) <= Math.abs(x - x1) ? 'start' : 'end';
  if (onStart) return 'start';
  if (onEnd) return 'end';
  return x > x0 && x < x1 ? 'body' : 'none';
}

/** `value` pulled onto the nearest target within `threshold`, and which target that was. */
export function snapTo(value: number, targets: readonly number[], threshold: number): { value: number; target: number | null } {
  let best: number | null = null;
  let bestGap = threshold;
  for (const t of targets) {
    const gap = Math.abs(t - value);
    if (gap <= bestGap) {
      best = t;
      bestGap = gap;
    }
  }
  return best === null ? { value, target: null } : { value: best, target: best };
}

/** Times an overlay edge snaps to: the playhead, both ends of the video, every clip cut and other overlays' edges. */
export function overlaySnapTargets(doc: VideoDocument, overlayId: string, playheadMs: number): number[] {
  const out = new Set<number>([0, documentDurationMs(doc), playheadMs]);
  for (const r of blockRanges(doc)) out.add(r.endMs);
  for (const o of doc.overlays) {
    if (o.id === overlayId) continue;
    out.add(o.startMs);
    out.add(o.endMs);
  }
  return [...out];
}

export type OverlayDrag = 'move' | 'start' | 'end';

/**
 * An overlay's window after a drag of `deltaMs` from `base`: a move keeps
 * its length, an edge keeps the other edge and the minimum length, and
 * whichever edge moved snaps to the targets.
 */
export function dragOverlayWindow(
  base: { startMs: number; endMs: number },
  drag: OverlayDrag,
  deltaMs: number,
  totalMs: number,
  targets: readonly number[],
  thresholdMs: number,
): { startMs: number; endMs: number; snapped: number | null } {
  const length = base.endMs - base.startMs;
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
  if (drag === 'move') {
    const maxStart = Math.max(0, totalMs - length);
    const raw = clamp(base.startMs + deltaMs, 0, maxStart);
    const byStart = snapTo(raw, targets, thresholdMs);
    const byEnd = snapTo(raw + length, targets, thresholdMs);
    let startMs = raw;
    let snapped: number | null = null;
    if (byStart.target !== null && byStart.value <= maxStart) {
      startMs = byStart.value;
      snapped = byStart.target;
    } else if (byEnd.target !== null && byEnd.value - length >= 0) {
      startMs = byEnd.value - length;
      snapped = byEnd.target;
    }
    startMs = Math.round(clamp(startMs, 0, maxStart));
    return { startMs, endMs: startMs + length, snapped };
  }
  if (drag === 'start') {
    const hi = Math.max(0, base.endMs - MIN_OVERLAY_MS);
    const s = snapTo(clamp(base.startMs + deltaMs, 0, hi), targets, thresholdMs);
    const startMs = Math.round(clamp(s.value, 0, hi));
    return { startMs, endMs: base.endMs, snapped: startMs === s.target ? s.target : null };
  }
  const lo = Math.min(totalMs, base.startMs + MIN_OVERLAY_MS);
  const e = snapTo(clamp(base.endMs + deltaMs, lo, totalMs), targets, thresholdMs);
  const endMs = Math.round(clamp(e.value, lo, totalMs));
  return { startMs: base.startMs, endMs, snapped: endMs === e.target ? e.target : null };
}

/** Slot the held tile is over, for a finger at `fingerX` and a tile row starting at `rowX`. */
export function reorderSlot(fingerX: number, rowX: number, count: number): number {
  'worklet';
  if (count <= 0) return 0;
  return Math.max(0, Math.min(count - 1, Math.floor((fingerX - rowX + TILE_GAP / 2) / TILE_PITCH)));
}

/** Where tile `index` sits while the tile held from `held` hovers over `target`. */
export function tileSlot(index: number, held: number, target: number): number {
  'worklet';
  if (index === held) return target;
  if (held < target && index > held && index <= target) return index - 1;
  if (held > target && index < held && index >= target) return index + 1;
  return index;
}

/** Row start that puts the held tile under the finger, so a hold with no movement lands on its own slot. */
export function tileRowStart(_count: number, held: number, fingerX: number, _width: number): number {
  return fingerX - held * TILE_PITCH - TILE_W / 2;
}

/** First frame to show for a clip tile or an empty filmstrip: the image itself, or nothing for a video (frames load apart). */
export function clipPictureUri(doc: VideoDocument, blockId: string): string | null {
  const cell = doc.blocks.find((b) => b.id === blockId)?.cells[0];
  const asset = cell ? assetById(doc, cell.assetId) : null;
  return asset?.kind === 'image' ? asset.localUri : null;
}
