import { useLayoutEffect, useMemo, useState } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { blockAt, updateCell, type VideoDocument } from '../../../../lib/edit-document';
import { onVideo, useStudioStore } from '../../../../lib/studio-store';
import type { EditCrop } from '../../../../lib/video-edit';
import { useEvent } from '../../editor/useEvent';
import { cellRect, FULL_FRAME, zoomCrop } from './geometry';

function pause() {
  useStudioStore.getState().setPlaying(false);
}

/** Pinch the selected cell on the preview. Only the release enters history. */
export function useClipZoom(doc: VideoDocument, width: number, height: number, watch: boolean) {
  const block = useStudioStore((s) => blockAt(doc, s.playheadMs)?.block);
  const selection = useStudioStore((s) => s.selection);
  const index = !watch && selection?.kind === 'block' && selection.blockId === block?.id ? selection.cellIndex : -1;
  const cell = block?.cells[index];
  const id = cell?.id;
  const split = !!block && block.layout !== 'single';
  const rect = cellRect(block?.layout ?? 'single', index, width, height);
  const base = cell?.crop ?? FULL_FRAME;
  const live = useSharedValue(base);
  const focus = useSharedValue({ x: 0, y: 0 });
  const [splitPreview, setSplitPreview] = useState<{ id: string; crop: EditCrop } | null>(null);

  useLayoutEffect(() => {
    live.set(base);
  }, [live, id, base]);

  const previewSplit = useEvent((clipId: string, crop: EditCrop) => {
    if (clipId === id) setSplitPreview({ id: clipId, crop });
  });
  const finish = useEvent((clipId: string, crop: EditCrop) => {
    if (split) setSplitPreview(null);
    if (!block || clipId !== id || (crop.scale === base.scale && crop.x === base.x && crop.y === base.y)) return;
    const store = useStudioStore.getState();
    store.commit(onVideo((d) => {
      const current = blockAt(d, store.playheadMs)?.block;
      if (current?.cells[index]?.id !== clipId) return d;
      return updateCell(d, block.id, index, { crop: crop.scale === 1 ? null : crop });
    }));
  });

  const { x, y, width: w, height: h } = rect;
  const gesture = useMemo(() => {
    const enabled = !!id && w > 0 && h > 0;
    const move = (crop: EditCrop) => {
      'worklet';
      live.set(crop);
      if (split && id) runOnJS(previewSplit)(id, crop);
    };
    const end = (success: boolean) => {
      'worklet';
      if (!success) live.set(base);
      if (id) runOnJS(finish)(id, live.get());
    };
    const pinch = Gesture.Pinch()
      .enabled(enabled)
      .onStart((e) => {
        focus.set({ x: (e.focalX - x) / w - 0.5, y: (e.focalY - y) / h - 0.5 });
        runOnJS(pause)();
      })
      .onUpdate((e) => {
        const start = focus.get();
        move(zoomCrop(base, e.scale, start.x, start.y, (e.focalX - x) / w - 0.5, (e.focalY - y) / h - 0.5));
      })
      .onEnd((_e, success) => end(success));
    const pan = Gesture.Pan()
      .enabled(enabled && base.scale > 1)
      .maxPointers(1)
      .minDistance(5)
      .onStart(() => { runOnJS(pause)(); })
      .onUpdate((e) => {
        move(zoomCrop(base, 1, 0, 0, e.translationX / w, e.translationY / h));
      })
      .onEnd((_e, success) => end(success));
    return Gesture.Race(pinch, pan);
  }, [id, w, h, x, y, split, base, focus, live, previewSplit, finish]);

  // Single clips use one transform below all overlays, including during playback.
  // Keep the player uncropped so a pinch never rebuilds the iOS composition.
  const saved = block?.cells[0]?.crop ?? FULL_FRAME;
  const mediaStyle = useAnimatedStyle(() => {
    const crop = split ? FULL_FRAME : id ? live.get() : saved;
    return { transform: [{ translateX: crop.x * width }, { translateY: crop.y * height }, { scale: crop.scale }] };
  });
  const uncropped = useMemo(() => ({
    ...doc,
    blocks: doc.blocks.map((b) => b.layout === 'single' && b.cells[0]?.crop
      ? { ...b, cells: [{ ...b.cells[0], crop: null }] }
      : b),
  }), [doc]);
  // Split screens need the existing per-cell renderer to clip each half independently.
  const preview = block && splitPreview && splitPreview.id === id
    ? updateCell(uncropped, block.id, index, { crop: splitPreview.crop })
    : uncropped;
  return { gesture, mediaStyle, preview };
}
