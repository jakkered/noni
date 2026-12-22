// The maths of the crop frame, as worklets: what a touch takes hold of, and
// where the frame's edges go when that is dragged. Points are px of the
// picture, whose top left is 0,0; a touch may land outside it.

export type CropFrame = { l: number; t: number; r: number; b: number };

export const LEFT = 1;
export const TOP = 2;
export const RIGHT = 4;
export const BOTTOM = 8;
/** The whole frame, slid over the picture. */
export const WHOLE = 15;

/** How far outside an edge a touch still takes it, and how far inside (less on a small frame, so its middle can be held). */
const REACH_OUT = 48;
const REACH_IN = 32;

/** The smallest the frame gets, in px on screen. */
export const MIN_FRAME = 44;

/** The low edge, the high edge or neither, for a touch at `at` along one side. */
function edgeAt(at: number, lo: number, hi: number): -1 | 0 | 1 {
  'worklet';
  const inside = Math.min(REACH_IN, (hi - lo) / 3);
  const low = at >= lo - REACH_OUT && at <= lo + inside;
  const high = at <= hi + REACH_OUT && at >= hi - inside;
  if (low && high) return at - lo <= hi - at ? -1 : 1;
  return low ? -1 : high ? 1 : 0;
}

/** What a touch takes: a corner, a side, the whole frame from inside it, or 0 for nothing. */
export function grabCrop(x: number, y: number, f: CropFrame): number {
  'worklet';
  if (x < f.l - REACH_OUT || x > f.r + REACH_OUT || y < f.t - REACH_OUT || y > f.b + REACH_OUT) return 0;
  const h = edgeAt(x, f.l, f.r);
  const v = edgeAt(y, f.t, f.b);
  const hold = (h < 0 ? LEFT : h > 0 ? RIGHT : 0) | (v < 0 ? TOP : v > 0 ? BOTTOM : 0);
  return hold === 0 ? WHOLE : hold;
}

/** The frame after a drag of (dx, dy) from `from`, inside a picture `w` by `h`. */
export function dragCrop(hold: number, from: CropFrame, dx: number, dy: number, w: number, h: number): CropFrame {
  'worklet';
  if (hold === WHOLE) {
    const mx = Math.max(-from.l, Math.min(w - from.r, dx));
    const my = Math.max(-from.t, Math.min(h - from.b, dy));
    return { l: from.l + mx, t: from.t + my, r: from.r + mx, b: from.b + my };
  }
  const minW = Math.min(MIN_FRAME, w / 2);
  const minH = Math.min(MIN_FRAME, h / 2);
  return {
    l: hold & LEFT ? Math.max(0, Math.min(from.r - minW, from.l + dx)) : from.l,
    t: hold & TOP ? Math.max(0, Math.min(from.b - minH, from.t + dy)) : from.t,
    r: hold & RIGHT ? Math.min(w, Math.max(from.l + minW, from.r + dx)) : from.r,
    b: hold & BOTTOM ? Math.min(h, Math.max(from.t + minH, from.b + dy)) : from.b,
  };
}
