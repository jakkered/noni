import { describe, expect, it } from 'vitest';

import { BOTTOM, dragCrop, grabCrop, LEFT, MIN_FRAME, RIGHT, TOP, WHOLE, type CropFrame } from './crop-frame';

const W = 300;
const H = 650;
const full: CropFrame = { l: 0, t: 0, r: W, b: H };

describe('the crop frame', () => {
  it('takes any side and any corner, from inside or outside the picture', () => {
    expect(grabCrop(150, 645, full)).toBe(BOTTOM);
    expect(grabCrop(150, H + 30, full)).toBe(BOTTOM);
    expect(grabCrop(150, -20, full)).toBe(TOP);
    expect(grabCrop(-25, 300, full)).toBe(LEFT);
    expect(grabCrop(W + 25, 300, full)).toBe(RIGHT);
    expect(grabCrop(-20, H + 20, full)).toBe(LEFT | BOTTOM);
    expect(grabCrop(W - 5, 5, full)).toBe(RIGHT | TOP);
    expect(grabCrop(150, 300, full)).toBe(WHOLE);
    expect(grabCrop(150, H + 90, full)).toBe(0);
  });

  it('a side moves alone, a corner moves two', () => {
    expect(dragCrop(BOTTOM, full, 40, -200, W, H)).toEqual({ l: 0, t: 0, r: W, b: H - 200 });
    expect(dragCrop(LEFT, full, 60, 99, W, H)).toEqual({ l: 60, t: 0, r: W, b: H });
    expect(dragCrop(RIGHT | TOP, full, -50, 80, W, H)).toEqual({ l: 0, t: 80, r: W - 50, b: H });
  });

  it('reaches any shape: a wide strip out of a tall screenshot', () => {
    let f = dragCrop(TOP, full, 0, 250, W, H);
    f = dragCrop(BOTTOM, f, 0, -300, W, H);
    expect(f).toEqual({ l: 0, t: 250, r: W, b: 350 });
    expect((f.r - f.l) / (f.b - f.t)).toBe(3);
    // And it is slid from its middle, not stuck to a side.
    expect(grabCrop(150, 300, f)).toBe(WHOLE);
    expect(dragCrop(WHOLE, f, 0, 900, W, H)).toEqual({ l: 0, t: H - 100, r: W, b: H });
  });

  it('never turns inside out or leaves the picture', () => {
    expect(dragCrop(LEFT, full, 9999, 0, W, H).l).toBe(W - MIN_FRAME);
    expect(dragCrop(BOTTOM, full, 0, 9999, W, H).b).toBe(H);
    expect(dragCrop(LEFT | TOP, { l: 100, t: 100, r: 200, b: 200 }, -999, -999, W, H)).toEqual({ l: 0, t: 0, r: 200, b: 200 });
  });

  it('a tiny frame can still be moved and grown', () => {
    const tiny: CropFrame = { l: 100, t: 100, r: 144, b: 144 };
    expect(grabCrop(122, 122, tiny)).toBe(WHOLE);
    expect(grabCrop(80, 122, tiny)).toBe(LEFT);
    expect(grabCrop(160, 160, tiny)).toBe(RIGHT | BOTTOM);
  });
});
