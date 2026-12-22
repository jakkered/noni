import { describe, expect, it } from 'vitest';

import { emptyVideoDocument, type Block, type Overlay, type VideoDocument } from '../../../../lib/edit-document';
import { FULL_FRAME, zoomCrop } from './geometry';
import {
  ADD_GAP,
  AUDIO_H,
  AUDIO_TOP,
  buildModel,
  CLIP_H,
  CLIP_TOP,
  dragOverlayWindow,
  grabAt,
  HANDLE_REACH_IN,
  HANDLE_REACH_OUT,
  hitTest,
  OVERLAY_AREA_H,
  OVERLAY_TOP,
  overlaySnapTargets,
  packRows,
  reorderSlot,
  rowMetrics,
  selectedBox,
  snapTo,
  tileRowStart,
  TILE_PITCH,
  TILE_W,
  tileSlot,
  TIMELINE_H,
} from './layout';
import {
  clampMsPerPx,
  DEFAULT_MS_PER_PX,
  MAX_MS_PER_PX,
  MIN_MS_PER_PX,
  msForOffset,
  offsetForMs,
  originAfterCut,
  rulerStepMs,
  zoomAround,
} from './scale';

const block = (id: string, ms: number, cells = 1): Block => ({
  id,
  layout: cells > 1 ? 'split_v' : 'single',
  cells: Array.from({ length: cells }, (_, i) => ({ id: `c${id}${i}`, assetId: 'a', inMs: 0, outMs: ms, speed: 1 as const, muted: false, crop: null })),
});
const text = (id: string, startMs: number, endMs: number): Overlay => ({ kind: 'text', id, text: id, color: '#FFFFFF', bg: false, size: 0.05, x: 0.5, y: 0.3, startMs, endMs });

function doc(overlays: Overlay[] = []): VideoDocument {
  return {
    ...emptyVideoDocument(),
    assets: [{ id: 'a', kind: 'video', localUri: 'file:///a.mp4', storagePath: null, durationMs: 60000, width: null, height: null }],
    blocks: [block('A', 2000), block('B', 4000, 2), block('C', 1000)],
    overlays,
  };
}

/** 10 ms a pixel: A is 0..200, B 200..600, C 600..700. */
const MS = 10;
const lanes = { add: true, audio: true };
const mid = CLIP_TOP + CLIP_H / 2;

describe('preview zoom', () => {
  it('anchors the content under the fingers when zooming and moving', () => {
    const first = zoomCrop(FULL_FRAME, 2, 0.25, -0.25, 0.25, -0.25);
    expect(first).toEqual({ scale: 2, x: -0.25, y: 0.25 });
    const moved = zoomCrop(first, 1, 0, 0, 0.125, 0.125);
    expect(moved).toEqual({ scale: 2, x: -0.125, y: 0.375 });
    expect(zoomCrop(first, 0.5, 0.25, -0.25, 0.25, -0.25)).toEqual(FULL_FRAME);
  });

  it('stops at the render limits and leaves no gaps at the edges', () => {
    expect(zoomCrop(FULL_FRAME, 10, 0, 0, -3, 2)).toEqual({ scale: 3, x: -1, y: 1 });
    expect(zoomCrop(FULL_FRAME, 1.5, 0, 0, 1, -1)).toEqual({ scale: 1.5, x: 0.25, y: -0.25 });
    expect(zoomCrop(FULL_FRAME, 0.1, 0, 0, -1, 1)).toEqual(FULL_FRAME);
  });
});

describe('time and pixels', () => {
  it('offset and time convert both ways through the origin', () => {
    const scale = { msPerPx: 12.5, originPx: 340 };
    for (const ms of [0, 1, 999, 4321, 60000]) {
      expect(msForOffset(offsetForMs(ms, scale), scale, 60000)).toBe(ms);
    }
    expect(offsetForMs(0, scale)).toBe(340);
  });

  it('a scroll offset outside the video reads as its start or its end', () => {
    const scale = { msPerPx: 10, originPx: 100 };
    expect(msForOffset(-50, scale, 5000)).toBe(0);
    expect(msForOffset(99999, scale, 5000)).toBe(5000);
  });

  it('zooming keeps the time under the playhead under the playhead', () => {
    let scale = { msPerPx: DEFAULT_MS_PER_PX, originPx: 0 };
    const offset = offsetForMs(7300, scale);
    for (const next of [5, 40, 12.3, 1, 9999]) {
      scale = zoomAround(scale, offset, next);
      expect(msForOffset(offset, scale, 60000)).toBe(7300);
      expect(scale.msPerPx).toBeGreaterThanOrEqual(MIN_MS_PER_PX);
      expect(scale.msPerPx).toBeLessThanOrEqual(MAX_MS_PER_PX);
    }
  });

  it('zoom is clamped and survives nonsense', () => {
    expect(clampMsPerPx(0)).toBe(DEFAULT_MS_PER_PX);
    expect(clampMsPerPx(Number.NaN)).toBe(DEFAULT_MS_PER_PX);
    expect(clampMsPerPx(-4)).toBe(DEFAULT_MS_PER_PX);
    expect(clampMsPerPx(0.001)).toBe(MIN_MS_PER_PX);
    expect(clampMsPerPx(1e9)).toBe(MAX_MS_PER_PX);
  });

  it('a cut before a point leaves that point where it was on screen', () => {
    const before = { msPerPx: 10, originPx: 50 };
    // A clip ended at 8000 ms; 1500 ms came off its front, so it now ends at 6500.
    const after = originAfterCut(before, 1500);
    expect(offsetForMs(6500, after)).toBe(offsetForMs(8000, before));
    expect(originAfterCut(after, -1500)).toEqual(before);
  });

  it('ruler labels spread out as the timeline zooms out', () => {
    expect(rulerStepMs(1000 / 320)).toBe(1000);
    expect(rulerStepMs(DEFAULT_MS_PER_PX)).toBe(2000);
    expect(rulerStepMs(1000 / 30)).toBe(5000);
    expect(rulerStepMs(MAX_MS_PER_PX)).toBe(10000);
  });
});

describe('buildModel', () => {
  it('lays clips end to end on a linear time axis with the add tile after the last', () => {
    const m = buildModel(doc(), MS);
    expect(m.clips.map((c) => [c.blockId, c.x, c.width, c.cells])).toEqual([
      ['A', 0, 200, 1],
      ['B', 200, 400, 2],
      ['C', 600, 100, 1],
    ]);
    expect(m.totalPx).toBe(700);
    expect(m.addX).toBe(700 + ADD_GAP);
  });

  it('stacks overlapping overlays into rows that stay inside the overlay area', () => {
    for (const count of [1, 2, 3, 6, 12, 40]) {
      const overlays = Array.from({ length: count }, (_, i) => text(`t${i}`, 0, 3000 + i));
      const m = buildModel(doc(overlays), MS);
      expect(m.rows).toBe(count);
      for (const bar of m.bars) {
        expect(bar.y).toBeGreaterThanOrEqual(OVERLAY_TOP - 1e-6);
        expect(bar.y + bar.height).toBeLessThanOrEqual(OVERLAY_TOP + OVERLAY_AREA_H + 1e-6);
      }
      const ys = new Set(m.bars.map((b) => b.y));
      expect(ys.size).toBe(count);
    }
  });

  it('overlays that do not overlap share the row nearest the clips', () => {
    const m = buildModel(doc([text('a', 0, 1000), text('b', 1000, 2000), text('c', 500, 1500)]), MS);
    const y = Object.fromEntries(m.bars.map((b) => [b.overlayId, b.y]));
    expect(y.a).toBe(y.b);
    expect(y.c).toBeLessThan(y.a);
    expect(packRows([text('a', 0, 1000), text('b', 1000, 2000)]).get('b')).toBe(0);
  });

  it('row metrics always fit', () => {
    for (let rows = 1; rows <= 40; rows++) {
      const { height, gap } = rowMetrics(rows);
      expect(height).toBeGreaterThan(0);
      expect(rows * height + (rows - 1) * gap).toBeLessThanOrEqual(OVERLAY_AREA_H + 1e-6);
    }
  });

  it('the lanes fit the timeline height', () => {
    expect(AUDIO_TOP + AUDIO_H).toBe(TIMELINE_H);
    expect(CLIP_TOP).toBeGreaterThan(OVERLAY_TOP + OVERLAY_AREA_H);
  });
});

describe('hitTest', () => {
  const m = buildModel(doc([text('low', 0, 3000), text('high', 1000, 2000)]), MS);

  it('finds the clip under a point, and the half of a split screen', () => {
    expect(hitTest(m, 10, mid, lanes)).toEqual({ kind: 'clip', blockId: 'A', cellIndex: 0, index: 0 });
    expect(hitTest(m, 199.9, mid, lanes)).toMatchObject({ blockId: 'A' });
    expect(hitTest(m, 200, mid, lanes)).toMatchObject({ blockId: 'B' });
    expect(hitTest(m, 300, CLIP_TOP + 4, lanes)).toMatchObject({ blockId: 'B', cellIndex: 0 });
    expect(hitTest(m, 300, CLIP_TOP + CLIP_H - 4, lanes)).toMatchObject({ blockId: 'B', cellIndex: 1 });
    expect(hitTest(m, -30, mid, lanes)).toEqual({ kind: 'none' });
  });

  it('finds the add tile after the last clip, only when there is one', () => {
    expect(hitTest(m, m.addX + 20, mid, lanes)).toEqual({ kind: 'add' });
    expect(hitTest(m, m.addX + 20, mid, { add: false, audio: true })).toEqual({ kind: 'none' });
  });

  it('finds the overlay bar in its own row', () => {
    const low = m.bars.find((b) => b.overlayId === 'low');
    const high = m.bars.find((b) => b.overlayId === 'high');
    if (!low || !high) throw new Error('bars missing');
    expect(hitTest(m, 150, low.y + low.height / 2, lanes)).toEqual({ kind: 'overlay', overlayId: 'low' });
    expect(hitTest(m, 150, high.y + high.height / 2, lanes)).toEqual({ kind: 'overlay', overlayId: 'high' });
    expect(hitTest(m, 50, high.y + high.height / 2, lanes)).toEqual({ kind: 'none' });
    expect(hitTest(m, 650, low.y + 2, lanes)).toEqual({ kind: 'none' });
  });

  it('keeps both stacked bars easy to tap and selects the correct side of a split', () => {
    const picture: Overlay = { kind: 'image', id: 'picture', assetId: 'a', startMs: 0, endMs: 2000, x: 0.5, y: 0.5, width: 0.4 };
    const cut = buildModel(doc([text('left', 0, 1000), text('right', 1000, 2000), picture]), MS);
    const [left, right, top] = cut.bars;
    expect(left.y).toBe(right.y);
    expect(left.height).toBeGreaterThanOrEqual(40);
    expect(top.height).toBeGreaterThanOrEqual(40);
    expect(hitTest(cut, 99, left.y + 10, lanes)).toMatchObject({ overlayId: 'left' });
    expect(hitTest(cut, 100, right.y + 10, lanes)).toMatchObject({ overlayId: 'right' });
    expect(hitTest(cut, 100, top.y + 10, lanes)).toMatchObject({ overlayId: 'picture' });
  });

  it('finds the sound lane, only when it is shown', () => {
    expect(hitTest(m, 300, AUDIO_TOP + 5, lanes)).toEqual({ kind: 'audio' });
    expect(hitTest(m, 300, AUDIO_TOP + 5, { add: true, audio: false })).toEqual({ kind: 'none' });
  });

  it('the ruler is nothing', () => {
    expect(hitTest(m, 100, 4, lanes)).toEqual({ kind: 'none' });
  });
});

describe('selectedBox and grabAt', () => {
  const m = buildModel(doc([text('t', 1000, 3000)]), MS);

  it('boxes the selected clip or overlay and nothing that is gone', () => {
    expect(selectedBox(m, { kind: 'block', blockId: 'B', cellIndex: 0 })).toEqual({ kind: 'clip', x0: 200, x1: 600, y0: CLIP_TOP, y1: CLIP_TOP + CLIP_H });
    expect(selectedBox(m, { kind: 'overlay', overlayId: 't' })).toMatchObject({ kind: 'overlay', x0: 100, x1: 300 });
    expect(selectedBox(m, { kind: 'block', blockId: 'gone', cellIndex: 0 }).kind).toBe('none');
    expect(selectedBox(m, null).kind).toBe('none');
  });

  it('a touch near an edge takes that handle, the middle takes the body', () => {
    const grab = (x: number) => grabAt(x, 200, 600, HANDLE_REACH_OUT, HANDLE_REACH_IN);
    expect(grab(200 - HANDLE_REACH_OUT)).toBe('start');
    expect(grab(200 + HANDLE_REACH_IN)).toBe('start');
    expect(grab(600 + HANDLE_REACH_OUT)).toBe('end');
    expect(grab(600 - HANDLE_REACH_IN)).toBe('end');
    expect(grab(400)).toBe('body');
    expect(grab(200 - HANDLE_REACH_OUT - 1)).toBe('none');
    expect(grab(600 + HANDLE_REACH_OUT + 1)).toBe('none');
  });

  it('on a clip narrower than two handles the nearer edge wins and the middle still scrubs', () => {
    const grab = (x: number) => grabAt(x, 100, 112, HANDLE_REACH_OUT, HANDLE_REACH_IN);
    expect(grab(95)).toBe('start');
    expect(grab(118)).toBe('end');
    expect(grab(103)).toBe('start');
    expect(grab(109)).toBe('end');
    expect(grab(106)).toBe('body');
  });
});

describe('snapping', () => {
  it('pulls onto the nearest target inside the threshold only', () => {
    expect(snapTo(1040, [0, 1000, 1100], 60)).toEqual({ value: 1000, target: 1000 });
    expect(snapTo(1060, [0, 1000, 1100], 60)).toEqual({ value: 1100, target: 1100 });
    expect(snapTo(500, [0, 1000], 60)).toEqual({ value: 500, target: null });
  });

  it('targets are the playhead, the ends, every cut and other overlays, never the overlay itself', () => {
    const d = doc([text('me', 300, 900), text('other', 2500, 3100)]);
    const targets = overlaySnapTargets(d, 'me', 4444).sort((a, b) => a - b);
    expect(targets).toEqual([0, 2000, 2500, 3100, 4444, 6000, 7000]);
  });
});

describe('dragOverlayWindow', () => {
  const base = { startMs: 2000, endMs: 4000 };
  const total = 7000;

  it('a move keeps the length and stays inside the video', () => {
    expect(dragOverlayWindow(base, 'move', 500, total, [], 0)).toMatchObject({ startMs: 2500, endMs: 4500 });
    expect(dragOverlayWindow(base, 'move', -99999, total, [], 0)).toMatchObject({ startMs: 0, endMs: 2000 });
    expect(dragOverlayWindow(base, 'move', 99999, total, [], 0)).toMatchObject({ startMs: 5000, endMs: 7000 });
  });

  it('a move snaps by either edge', () => {
    expect(dragOverlayWindow(base, 'move', 960, total, [3000], 80)).toEqual({ startMs: 3000, endMs: 5000, snapped: 3000 });
    expect(dragOverlayWindow(base, 'move', 2040, total, [6000], 80)).toEqual({ startMs: 4000, endMs: 6000, snapped: 6000 });
  });

  it('an edge keeps the other edge and the minimum length', () => {
    expect(dragOverlayWindow(base, 'start', 99999, total, [], 0)).toMatchObject({ startMs: 3800, endMs: 4000 });
    expect(dragOverlayWindow(base, 'start', -99999, total, [], 0)).toMatchObject({ startMs: 0, endMs: 4000 });
    expect(dragOverlayWindow(base, 'end', -99999, total, [], 0)).toMatchObject({ startMs: 2000, endMs: 2200 });
    expect(dragOverlayWindow(base, 'end', 99999, total, [], 0)).toMatchObject({ startMs: 2000, endMs: 7000 });
  });

  it('an edge snaps, but never through the other edge', () => {
    expect(dragOverlayWindow(base, 'end', 950, total, [5000], 80)).toEqual({ startMs: 2000, endMs: 5000, snapped: 5000 });
    const squeezed = dragOverlayWindow(base, 'end', -1950, total, [2000], 80);
    expect(squeezed.endMs).toBe(2200);
    expect(squeezed.snapped).toBeNull();
  });

  it('never answers an empty or inverted window', () => {
    for (const kind of ['move', 'start', 'end'] as const) {
      for (const delta of [-99999, -1, 0, 1, 99999]) {
        const w = dragOverlayWindow(base, kind, delta, total, [0, 2000, 4000, 7000], 100);
        expect(w.endMs - w.startMs).toBeGreaterThanOrEqual(200);
        expect(w.startMs).toBeGreaterThanOrEqual(0);
        expect(w.endMs).toBeLessThanOrEqual(total);
      }
    }
  });
});

describe('reorder tiles', () => {
  it('the finger picks the slot it is over, held inside the row', () => {
    expect(reorderSlot(100 + TILE_W / 2, 100, 4)).toBe(0);
    expect(reorderSlot(100 + TILE_PITCH * 2 + TILE_W / 2, 100, 4)).toBe(2);
    expect(reorderSlot(-500, 100, 4)).toBe(0);
    expect(reorderSlot(5000, 100, 4)).toBe(3);
    expect(reorderSlot(0, 0, 0)).toBe(0);
  });

  it('tiles between where it was held and where it hovers step aside by one', () => {
    const slots = (held: number, target: number) => [0, 1, 2, 3, 4].map((i) => tileSlot(i, held, target));
    expect(slots(1, 1)).toEqual([0, 1, 2, 3, 4]);
    expect(slots(1, 3)).toEqual([0, 3, 1, 2, 4]);
    expect(slots(3, 0)).toEqual([1, 2, 3, 0, 4]);
    for (let held = 0; held < 5; held++) {
      for (let target = 0; target < 5; target++) {
        expect([...slots(held, target)].sort()).toEqual([0, 1, 2, 3, 4]);
      }
    }
  });

  it('the held tile sits under the finger, so a hold with no drag lands on its own slot', () => {
    const short = tileRowStart(3, 0, 300, 390);
    expect(reorderSlot(300, short, 3)).toBe(0);
    const long = tileRowStart(20, 12, 200, 390);
    expect(long + 12 * TILE_PITCH + TILE_W / 2).toBe(200);
  });
});
