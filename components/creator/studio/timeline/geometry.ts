import type { BlockLayout } from '../../../../lib/edit-document';
import { MAX_CROP_SCALE, type EditCrop } from '../../../../lib/video-edit';

export type CellRect = { x: number; y: number; width: number; height: number };

/** Where cell `index` of a block sits inside a frame of the given size.
 * Mirrors cellRect in CompositionBuilder.swift. */
export function cellRect(layout: BlockLayout, index: number, width: number, height: number): CellRect {
  if (layout === 'split_v') {
    return { x: 0, y: index === 0 ? 0 : height / 2, width, height: height / 2 };
  }
  if (layout === 'split_h') {
    return { x: index === 0 ? 0 : width / 2, y: 0, width: width / 2, height };
  }
  return { x: 0, y: 0, width, height };
}

export function clamp(n: number, lo: number, hi: number): number {
  'worklet';
  return Math.max(lo, Math.min(hi, n));
}

export const FULL_FRAME: EditCrop = { scale: 1, x: 0, y: 0 };

/** Keep the point between the fingers under them. Coordinates are fractions from the cell centre. */
export function zoomCrop(base: EditCrop, factor: number, fromX: number, fromY: number, toX: number, toY: number): EditCrop {
  'worklet';
  const scale = clamp(base.scale * factor, 1, MAX_CROP_SCALE);
  if (scale === 1) return FULL_FRAME;
  const ratio = scale / base.scale;
  const edge = (scale - 1) / 2;
  return {
    scale,
    x: clamp(toX - (fromX - base.x) * ratio, -edge, edge),
    y: clamp(toY - (fromY - base.y) * ratio, -edge, edge),
  };
}
