// One stage item's gestures: drag to move, pinch to resize, tap. Position and
// scale live in shared values on the UI thread; the document is written once
// on release through the callbacks. A drag snaps to both centre lines, and
// below the bin line the item shrinks: letting go there deletes it. What the
// drag is doing is published to the overlay UI store so the layer can draw
// the guides, the feed's buttons and the bin.
// Shared values are mutated inside gesture worklets built during render,
// which the React Compiler rules read as ref writes; that is the documented
// Reanimated pattern.
/* eslint-disable react-hooks/refs, react-hooks/immutability */
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Gesture } from 'react-native-gesture-handler';
import {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type AnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import type { ViewStyle } from 'react-native';

import { BIN_Y, clampCenter, clampValue, snapCenterX, snapCenterY, snapRatio } from './geometry';
import { useStudioStore } from '../../../../lib/studio-store';
import { rigid, soft, tick } from '../haptics';
import { beginGesture, endGesture } from './overlay-actions';
import { useOverlayUi } from './overlay-ui-store';
import { useStagePinch } from './stage-pinch';

const TAP_SLOP_PX = 4;
const TAP_MAX_MS = 350;
/** How small an item gets over the bin. */
const BIN_SCALE = 0.45;

export type StageGestureParams = {
  x: number;
  y: number;
  /** Rendered size; a change settles the live scale back to 1. */
  size: number;
  stageWidth: number;
  stageHeight: number;
  minRatio: number;
  maxRatio: number;
  onMove: (x: number, y: number) => void;
  onScale: (ratio: number, x: number, y: number) => void;
  onTap: () => void;
  /** Let go over the bin. Called inside the open gesture, so it is one undo step. */
  onDrop: () => void;
  /** The selected item: a pinch anywhere on the stage sizes it. `id` names it. */
  selected?: boolean;
  id?: string;
  /** Half the item's height as a fraction of the stage, measured: with `safeTop`, its top edge stays below that line. */
  halfHeight?: SharedValue<number>;
  safeTop?: number;
};

export type StageGesture = {
  gesture: ReturnType<typeof Gesture.Race>;
  itemStyle: AnimatedStyle<ViewStyle>;
};

export function useStageGesture(params: StageGestureParams): StageGesture {
  const { x, y, size, stageWidth, stageHeight, minRatio, maxRatio, halfHeight, safeTop } = params;
  const latest = useRef(params);
  useLayoutEffect(() => {
    latest.current = params;
  });

  const liveX = useSharedValue(x);
  const liveY = useSharedValue(y);
  const scale = useSharedValue(1);
  const shrink = useSharedValue(1);
  /** Bit 1: on the vertical centre line. Bit 2: on the horizontal one. Bit 4: over the bin. */
  const flags = useSharedValue(0);
  const activeCount = useSharedValue(0);
  const startX = useSharedValue(x);
  const startY = useSharedValue(y);
  const startScale = useSharedValue(1);

  // Before the frame is drawn: the new size and the settled scale land together, so a pinch let go never flashes at double size.
  useLayoutEffect(() => {
    if (activeCount.value > 0) return;
    liveX.value = x;
    liveY.value = y;
    scale.value = 1;
    shrink.value = 1;
  }, [x, y, size, stageWidth, stageHeight, liveX, liveY, scale, shrink, activeCount]);

  // Drag and pinch can run together. They share one open gesture in the
  // store: the first to start opens it, the last to end writes both results.
  const live = useRef(0);
  /** A drag let go over the bin while a pinch was still down: remembered until the last finger lifts. */
  const drop = useRef(false);
  // The item left the stage under a finger (the playhead moved off it): no release will ever arrive.
  useEffect(
    () => () => {
      if (live.current === 0) return;
      live.current = 0;
      useOverlayUi.getState().endDrag();
      endGesture();
    },
    [],
  );
  const begin = useCallback((dragging: boolean) => {
    if (live.current === 0) {
      useStudioStore.getState().setPlaying(false);
      beginGesture();
      soft();
    }
    if (dragging) useOverlayUi.getState().setDrag({ dragging: true });
    live.current += 1;
  }, []);
  const flag = useCallback((now: number, before: number) => {
    const ui = useOverlayUi.getState();
    ui.setDrag({ guideV: (now & 1) !== 0, guideH: (now & 2) !== 0, overBin: (now & 4) !== 0 });
    // A tick for each line or bin the item newly lands on, none for leaving one.
    if ((now & ~before) !== 0) tick();
  }, []);
  const finish = useCallback((nx: number, ny: number, ratio: number, dropped: boolean, wasDrag: boolean) => {
    if (wasDrag) useOverlayUi.getState().endDrag();
    live.current = Math.max(0, live.current - 1);
    drop.current ||= dropped;
    if (live.current > 0) return;
    const p = latest.current;
    const binned = drop.current;
    drop.current = false;
    if (binned) {
      rigid();
      p.onDrop();
    } else if (ratio !== 1) p.onScale(ratio, nx, ny);
    else if (nx !== p.x || ny !== p.y) p.onMove(nx, ny);
    else endGesture();
  }, []);
  const tap = useCallback(() => latest.current.onTap(), []);

  const { selected = false, id } = params;
  useEffect(() => {
    if (!selected || !id) return;
    useStagePinch.getState().set({ id, scale, startScale, activeCount, liveX, liveY, minRatio, maxRatio, begin, finish });
    return () => useStagePinch.getState().clear(id);
  }, [selected, id, scale, startScale, activeCount, liveX, liveY, minRatio, maxRatio, begin, finish]);

  // A pinch can start on top of an overlay while framing a clip. A tap still selects the overlay.
  const framing = useStudioStore((s) => s.selection?.kind === 'block');
  const pan = Gesture.Pan()
    .enabled(!framing)
    .minDistance(TAP_SLOP_PX)
    .onStart(() => {
      activeCount.value += 1;
      startX.value = liveX.value;
      startY.value = liveY.value;
      flags.value = 0;
      runOnJS(begin)(true);
    })
    .onUpdate((e) => {
      if (stageWidth <= 0 || stageHeight <= 0) return;
      const c = clampCenter(
        startX.value + e.translationX / stageWidth,
        startY.value + e.translationY / stageHeight,
      );
      // Text never rides up under the platform's top bar.
      if (safeTop != null && halfHeight) c.y = Math.max(c.y, Math.min(0.5, safeTop + halfHeight.value));
      const nx = snapCenterX(c.x);
      const ny = snapCenterY(c.y);
      liveX.value = nx;
      liveY.value = ny;
      // Only a move downward arms the bin, so nudging something that already sits low never deletes it.
      const over = ny > BIN_Y && ny > startY.value + 0.02;
      const next = (nx === 0.5 ? 1 : 0) | (ny === 0.5 ? 2 : 0) | (over ? 4 : 0);
      const before = flags.value;
      if (next !== before) {
        flags.value = next;
        if ((next & 4) !== (before & 4)) shrink.value = withTiming(over ? BIN_SCALE : 1, { duration: 140 });
        runOnJS(flag)(next, before);
      }
    })
    .onEnd((_e, success) => {
      activeCount.value -= 1;
      // A drag the system took away (a call, the app switcher) puts the item back and never deletes.
      const dropped = success && (flags.value & 4) !== 0;
      flags.value = 0;
      if (!success) {
        liveX.value = startX.value;
        liveY.value = startY.value;
      }
      // A dropped item is on its way out; it stays small instead of flashing back first.
      if (!dropped) shrink.value = 1;
      runOnJS(finish)(liveX.value, liveY.value, scale.value, dropped, true);
    });

  const pinch = Gesture.Pinch()
    .enabled(!framing)
    .onStart(() => {
      activeCount.value += 1;
      startScale.value = scale.value;
      runOnJS(begin)(false);
    })
    .onUpdate((e) => {
      scale.value = clampValue(snapRatio(startScale.value * e.scale), minRatio, maxRatio);
    })
    .onEnd(() => {
      activeCount.value -= 1;
      runOnJS(finish)(liveX.value, liveY.value, scale.value, false, false);
    });

  const tapGesture = Gesture.Tap()
    .maxDuration(TAP_MAX_MS)
    .maxDistance(TAP_SLOP_PX * 2)
    .onEnd((_e, success) => {
      if (success) runOnJS(tap)();
    });

  const gesture = Gesture.Race(Gesture.Simultaneous(pan, pinch), tapGesture);

  const itemStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + 0.55 * ((shrink.value - BIN_SCALE) / (1 - BIN_SCALE)),
    transform: [
      { translateX: (liveX.value - 0.5) * stageWidth },
      { translateY: (liveY.value - 0.5) * stageHeight },
      { scale: scale.value * shrink.value },
    ],
  }));

  return { gesture, itemStyle };
}
