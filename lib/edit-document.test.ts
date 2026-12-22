import { describe, expect, it } from 'vitest';

import {
  addOverlay,
  blockAt,
  blockDurationMs,
  blockRanges,
  clampClip,
  defaultOverlayWindow,
  deleteBlock,
  documentDurationMs,
  emptyVideoDocument,
  MAX_BLOCKS,
  MAX_OVERLAYS,
  MIN_CLIP_MS,
  MIN_OVERLAY_MS,
  moveBlock,
  overlaysAt,
  parseEditDocument,
  rippleOverlays,
  serializeEditDocument,
  setCellSpeed,
  splitBlockAt,
  splitOverlayAt,
  trimCell,
  updateOverlay,
  type Block,
  type Clip,
  type ImageOverlay,
  type MediaAsset,
  type TextOverlay,
  type VideoDocument,
} from './edit-document';

const video = (id: string, durationMs: number | null): MediaAsset => ({ id, kind: 'video', localUri: `file:///${id}.mp4`, storagePath: null, durationMs, width: null, height: null });
const image = (id: string): MediaAsset => ({ id, kind: 'image', localUri: `file:///${id}.jpg`, storagePath: null, durationMs: null, width: null, height: null });
const cell = (assetId: string, inMs: number, outMs: number, speed: Clip['speed'] = 1): Clip => ({ id: `c-${assetId}-${inMs}`, assetId, inMs, outMs, speed, muted: false, crop: null });
const block = (id: string, ...cells: Clip[]): Block => ({ id, layout: cells.length > 1 ? 'split_v' : 'single', cells });
const text = (id: string, startMs: number, endMs: number): TextOverlay => ({ kind: 'text', id, text: id, color: '#FFFFFF', bg: false, size: 0.05, x: 0.5, y: 0.3, startMs, endMs });

/** Three 4 second clips cut from 10 second takes: A 0..4, B 4..8, C 8..12. */
function three(overlays: (TextOverlay | ImageOverlay)[] = []): VideoDocument {
  return {
    ...emptyVideoDocument(),
    assets: [video('a', 10000), video('b', 10000), video('c', 10000)],
    blocks: [block('A', cell('a', 2000, 6000)), block('B', cell('b', 2000, 6000)), block('C', cell('c', 2000, 6000))],
    overlays,
  };
}

const windows = (doc: VideoDocument) => doc.overlays.map((o) => [o.id, o.startMs, o.endMs]);
const lengths = (doc: VideoDocument) => doc.blocks.map(blockDurationMs);

describe('clampClip', () => {
  it('keeps the range inside the source and at least the minimum long', () => {
    expect(clampClip(cell('a', -500, 99999), video('a', 10000))).toMatchObject({ inMs: 0, outMs: 10000 });
    expect(clampClip(cell('a', 5000, 5000), video('a', 10000))).toMatchObject({ inMs: 5000, outMs: 5000 + MIN_CLIP_MS });
    expect(clampClip(cell('a', 9990, 9995), video('a', 10000))).toMatchObject({ inMs: 10000 - MIN_CLIP_MS, outMs: 10000 });
  });

  it('never clamps a take whose length is unknown or zero down to nothing', () => {
    expect(clampClip(cell('a', 0, 3000), video('a', 0))).toMatchObject({ inMs: 0, outMs: 3000 });
    expect(clampClip(cell('a', 0, 3000), video('a', null))).toMatchObject({ inMs: 0, outMs: 3000 });
    const stretched = clampClip(cell('a', 0, 9000), video('a', 0));
    expect(stretched.outMs - stretched.inMs).toBeGreaterThanOrEqual(MIN_CLIP_MS);
  });

  it('scales the minimum length with the speed', () => {
    const fast = clampClip(cell('a', 1000, 1000, 2), video('a', 10000));
    expect(fast.outMs - fast.inMs).toBe(MIN_CLIP_MS * 2);
  });
});

describe('trimCell', () => {
  it('trims either edge by an output delta', () => {
    expect(trimCell(three(), 'A', 0, 'in', 1000).blocks[0].cells[0]).toMatchObject({ inMs: 3000, outMs: 6000 });
    expect(trimCell(three(), 'A', 0, 'out', -1000).blocks[0].cells[0]).toMatchObject({ inMs: 2000, outMs: 5000 });
  });

  it('stops at the footage and never crosses the other edge', () => {
    for (const delta of [-99999, 99999]) {
      for (const edge of ['in', 'out'] as const) {
        const c = trimCell(three(), 'A', 0, edge, delta).blocks[0].cells[0];
        expect(c.inMs).toBeGreaterThanOrEqual(0);
        expect(c.outMs).toBeLessThanOrEqual(10000);
        expect(c.outMs - c.inMs).toBeGreaterThanOrEqual(MIN_CLIP_MS);
      }
    }
    expect(trimCell(three(), 'A', 0, 'out', 99999).blocks[0].cells[0].outMs).toBe(10000);
    expect(trimCell(three(), 'A', 0, 'in', -99999).blocks[0].cells[0].inMs).toBe(0);
  });

  it('returns the same document when the clip is already at its limit', () => {
    const atEnd = trimCell(three(), 'A', 0, 'out', 99999);
    expect(trimCell(atEnd, 'A', 0, 'out', 500)).toBe(atEnd);
    expect(trimCell(three(), 'nope', 0, 'out', 500)).toEqual(three());
  });

  it('honours speed: an output second is two source seconds at 2x', () => {
    const doc = { ...three(), blocks: [block('A', cell('a', 2000, 6000, 2))] };
    expect(trimCell(doc, 'A', 0, 'out', -500).blocks[0].cells[0].outMs).toBe(5000);
  });

  it('lets a picture grow and shrink from the left too', () => {
    const doc: VideoDocument = { ...emptyVideoDocument(), assets: [image('p')], blocks: [block('P', cell('p', 0, 3000))] };
    expect(trimCell(doc, 'P', 0, 'in', 1000).blocks[0].cells[0]).toMatchObject({ inMs: 0, outMs: 2000 });
    expect(trimCell(doc, 'P', 0, 'in', -1500).blocks[0].cells[0]).toMatchObject({ inMs: 0, outMs: 4500 });
    expect(trimCell(doc, 'P', 0, 'in', 99999).blocks[0].cells[0].outMs).toBe(MIN_CLIP_MS);
  });
});

describe('splitBlockAt', () => {
  it('cuts the block under the time into two that add up to it', () => {
    const cut = splitBlockAt(three(), 5000);
    expect(lengths(cut)).toEqual([4000, 1000, 3000, 4000]);
    expect(cut.blocks[1].id).toBe('B');
    expect(cut.blocks[1].cells[0]).toMatchObject({ inMs: 2000, outMs: 3000 });
    expect(cut.blocks[2].cells[0]).toMatchObject({ inMs: 3000, outMs: 6000 });
    expect(documentDurationMs(cut)).toBe(12000);
  });

  it('does nothing at a clip edge, within the minimum of one, or past the end', () => {
    const doc = three();
    for (const t of [0, 4000, 4000 + MIN_CLIP_MS - 1, 8000 - MIN_CLIP_MS + 1, 12000, 20000, -5]) {
      expect(splitBlockAt(doc, t)).toBe(doc);
    }
    expect(splitBlockAt(doc, 4000 + MIN_CLIP_MS)).not.toBe(doc);
  });

  it('splits both halves of a split screen at the same output time', () => {
    const doc: VideoDocument = { ...emptyVideoDocument(), assets: [video('a', 10000), video('b', 10000)], blocks: [block('S', cell('a', 0, 4000), cell('b', 1000, 9000, 2))] };
    const cut = splitBlockAt(doc, 1000);
    expect(cut.blocks[0].cells.map((c) => c.outMs)).toEqual([1000, 3000]);
    expect(cut.blocks[1].cells.map((c) => c.inMs)).toEqual([1000, 3000]);
    expect(lengths(cut)).toEqual([1000, 3000]);
  });

  it('stops at the most blocks a saved document keeps', () => {
    const blocks = Array.from({ length: MAX_BLOCKS }, (_, i) => block(`B${i}`, cell('a', 0, 2000)));
    const full: VideoDocument = { ...emptyVideoDocument(), assets: [video('a', 10000)], blocks };
    expect(splitBlockAt(full, 1000)).toBe(full);
  });
});

describe('splitOverlayAt', () => {
  it('keeps the layer order and gives the cut frame to the independent right piece', () => {
    const original = text('blue', 500, 7200);
    const other = text('above', 0, 12000);
    const doc = three([original, other]);
    const cut = splitOverlayAt(doc, original.id, 4000);
    const [left, right] = cut.overlays;
    expect(cut.blocks).toBe(doc.blocks);
    expect(left).toEqual({ ...original, endMs: 4000 });
    expect(right.id).not.toBe(left.id);
    expect(right).toEqual({ ...original, id: right.id, startMs: 4000 });
    expect(overlaysAt(cut, 3999)).toEqual([left, other]);
    expect(overlaysAt(cut, 4000)).toEqual([right, other]);
    const changed = updateOverlay(cut, right.id, { text: 'new' });
    expect(changed.overlays[0]).toBe(left);
    expect(changed.overlays[1]).toMatchObject({ text: 'new' });
    expect(windows(doc)).toEqual([['blue', 500, 7200], ['above', 0, 12000]]);
  });

  it('keeps the same cropped picture and placement on both sides without copying media', () => {
    const photo: ImageOverlay = { kind: 'image', id: 'purple', assetId: 'p', startMs: 100, endMs: 5000, x: 0.45, y: 0.3, width: 0.7, crop: { x: 0.1, y: 0.2, width: 0.7, height: 0.4 } };
    const doc = three([photo]);
    doc.assets.push(image('p'));
    const cut = splitOverlayAt(doc, photo.id, 1500);
    expect(cut.assets).toBe(doc.assets);
    expect(cut.overlays[1]).toEqual({ ...photo, startMs: 1500, id: cut.overlays[1].id });
  });

  it('continues a screen recording after repeated cuts and reopening the draft', () => {
    const recording: ImageOverlay = { kind: 'image', id: 'screen', assetId: 'b', startMs: 500, endMs: 12000, x: 0.5, y: 0.5, width: 0.4 };
    const cut = splitOverlayAt(three([recording]), recording.id, 1500);
    const again = splitOverlayAt(cut, cut.overlays[1].id, 5400);
    const saved = parseEditDocument(serializeEditDocument(again));
    expect(saved?.format === 'video' && saved.overlays).toMatchObject([
      { startMs: 500, endMs: 1500 },
      { startMs: 1500, endMs: 5400, sourceOffsetMs: 1000 },
      { startMs: 5400, endMs: 12000, sourceOffsetMs: 4900 },
    ]);
  });

  it('rejects missing selections, short pieces and cuts beyond the saved layer limit', () => {
    const doc = three([text('t', 1000, 3000)]);
    for (const time of [0, 1199, 2801, 4000, NaN]) expect(splitOverlayAt(doc, 't', time)).toBe(doc);
    expect(splitOverlayAt(doc, 't', 1200).overlays).toHaveLength(2);
    expect(splitOverlayAt(doc, 'other', 2000)).toBe(doc);
    const full = three(Array.from({ length: MAX_OVERLAYS }, (_, i) => text(String(i), 0, 3000)));
    expect(splitOverlayAt(full, '0', 2000)).toBe(full);
  });
});

describe('blockAt', () => {
  it('answers the first clip before the start and the last at or past the end', () => {
    expect(blockAt(three(), -10)?.block.id).toBe('A');
    expect(blockAt(three(), 3999)?.block.id).toBe('A');
    expect(blockAt(three(), 4000)?.block.id).toBe('B');
    expect(blockAt(three(), 12000)?.block.id).toBe('C');
    expect(blockAt(emptyVideoDocument(), 0)).toBeNull();
  });
});

describe('overlays after the clips under them change', () => {
  it('a trim from the right pulls later overlays in and ends one that ran past the cut at the cut', () => {
    const doc = three([text('on-a', 500, 3500), text('on-b', 5000, 7000), text('a-to-b', 3000, 5000)]);
    const out = trimCell(doc, 'A', 0, 'out', -1000);
    expect(windows(out)).toEqual([
      ['on-a', 500, 3000],
      ['on-b', 4000, 6000],
      ['a-to-b', 3000, 4000],
    ]);
  });

  it('a trim from the left keeps text on the frame it sat on', () => {
    const doc = three([text('on-a', 2000, 3500), text('on-b', 5000, 7000)]);
    expect(windows(trimCell(doc, 'A', 0, 'in', 1000))).toEqual([
      ['on-a', 1000, 2500],
      ['on-b', 4000, 6000],
    ]);
  });

  it('drops an overlay whose footage was trimmed away, instead of leaving a flash at the cut', () => {
    const doc = three([text('early', 0, 800), text('later', 2000, 3000)]);
    expect(windows(trimCell(doc, 'A', 0, 'in', 1500))).toEqual([['later', 500, 1500]]);
  });

  it('deleting a clip takes its overlays with it and closes the gap for the rest', () => {
    const doc = three([text('on-a', 500, 3500), text('on-b', 4500, 7500), text('on-c', 9000, 11000), text('b-to-c', 6000, 9000)]);
    const out = deleteBlock(doc, 'B');
    expect(windows(out)).toEqual([
      ['on-a', 500, 3500],
      ['on-c', 5000, 7000],
      ['b-to-c', 4000, 5000],
    ]);
    for (const o of out.overlays) expect(o.endMs).toBeLessThanOrEqual(documentDurationMs(out));
  });

  it('deleting the last clip never leaves an overlay past the end', () => {
    const out = deleteBlock(three([text('on-c', 9000, 11000), text('b-to-c', 7000, 9500)]), 'C');
    expect(windows(out)).toEqual([['b-to-c', 7000, 8000]]);
  });

  it('deleting every clip clears the overlays', () => {
    const doc = three([text('t', 0, 1000)]);
    const none = ['A', 'B', 'C'].reduce((d, id) => deleteBlock(d, id), doc);
    expect(none.blocks).toEqual([]);
    expect(none.overlays).toEqual([]);
  });

  it('an image overlay dropped with its clip gives up its asset', () => {
    const pic: ImageOverlay = { kind: 'image', id: 'pic', assetId: 'p', x: 0.5, y: 0.5, width: 0.4, startMs: 4500, endMs: 7000 };
    const doc = { ...three([pic]), assets: [...three().assets, image('p')] };
    const out = deleteBlock(doc, 'B');
    expect(out.overlays).toEqual([]);
    expect(out.assets.map((a) => a.id)).toEqual(['a', 'c']);
  });

  it('a reorder carries each overlay with its clip', () => {
    const doc = three([text('on-a', 500, 3500), text('on-c', 9000, 11000)]);
    const out = moveBlock(doc, 'C', 0);
    expect(out.blocks.map((b) => b.id)).toEqual(['C', 'A', 'B']);
    expect(windows(out)).toEqual([
      ['on-a', 4500, 7500],
      ['on-c', 1000, 3000],
    ]);
  });

  it('an overlay across two clips that swap keeps its length from where it starts', () => {
    const out = moveBlock(three([text('a-to-b', 3000, 5000)]), 'B', 0);
    const [o] = out.overlays;
    expect(o.startMs).toBe(7000);
    expect(o.endMs - o.startMs).toBe(2000);
    expect(o.endMs).toBeLessThanOrEqual(documentDurationMs(out));
  });

  it('a speed change keeps text on its frames', () => {
    const out = setCellSpeed(three([text('on-a', 1000, 3000), text('on-b', 5000, 6000)]), 'A', 0, 2);
    expect(lengths(out)).toEqual([2000, 4000, 4000]);
    expect(windows(out)).toEqual([
      ['on-a', 500, 1500],
      ['on-b', 3000, 4000],
    ]);
  });

  it('leaves the document alone when nothing moved', () => {
    const doc = three([text('on-a', 500, 3500)]);
    expect(rippleOverlays(doc, doc)).toBe(doc);
    expect(moveBlock(doc, 'A', 0)).toBe(doc);
  });

  it('a split moves no overlay', () => {
    const doc = three([text('a-to-b', 3000, 5000)]);
    expect(windows(splitBlockAt(doc, 2000))).toEqual(windows(doc));
  });
});

describe('defaultOverlayWindow', () => {
  it('opens at the playhead for the default length', () => {
    expect(defaultOverlayWindow(three(), 2000)).toEqual({ startMs: 2000, endMs: 5000 });
  });

  it('is pulled back from the end of the video instead of opening as a flash', () => {
    expect(defaultOverlayWindow(three(), 12000)).toEqual({ startMs: 9000, endMs: 12000 });
    expect(defaultOverlayWindow(three(), 11600)).toEqual({ startMs: 9000, endMs: 12000 });
    expect(defaultOverlayWindow(three(), 10500)).toEqual({ startMs: 10500, endMs: 12000 });
  });

  it('fits a video shorter than the default length', () => {
    const short: VideoDocument = { ...emptyVideoDocument(), assets: [video('a', 10000)], blocks: [block('A', cell('a', 0, 800))] };
    expect(defaultOverlayWindow(short, 800)).toEqual({ startMs: 0, endMs: 800 });
    const added = addOverlay(short, { ...text('t', 0, 0), ...defaultOverlayWindow(short, 800) });
    expect(added.overlays[0].endMs - added.overlays[0].startMs).toBeGreaterThanOrEqual(MIN_OVERLAY_MS);
  });

  it('never answers outside the video for a wild playhead', () => {
    for (const t of [-500, 99999, Number.NaN]) {
      const w = defaultOverlayWindow(three(), Number.isNaN(t) ? 0 : t);
      expect(w.startMs).toBeGreaterThanOrEqual(0);
      expect(w.endMs).toBeLessThanOrEqual(12000);
      expect(w.endMs).toBeGreaterThan(w.startMs);
    }
  });
});

describe('blockRanges', () => {
  it('lays blocks end to end, a split screen as long as its shorter half', () => {
    const doc: VideoDocument = { ...emptyVideoDocument(), assets: [video('a', 10000), video('b', 10000)], blocks: [block('S', cell('a', 0, 4000), cell('b', 0, 2500)), block('B', cell('b', 0, 1000))] };
    expect(blockRanges(doc).map((r) => [r.startMs, r.endMs])).toEqual([
      [0, 2500],
      [2500, 3500],
    ]);
  });
});
