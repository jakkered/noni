// Crop a picture pop-up: the whole file on a dark screen with a frame on it.
// Any side or corner drags, from inside the picture or from the dark around
// it; the middle slides the frame (crop-frame.ts). The frame
// lives in shared values on the UI thread, so it follows the finger exactly;
// the crop is written to the document once, on Done.
// Shared values are written in gesture worklets and handlers built during render, which the React Compiler rules
// read as ref writes; that is the documented Reanimated pattern (see useStageGesture).
/* eslint-disable react-hooks/immutability */
import { useEffect, useMemo, useState, type JSX } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ImageOverlay, MediaAsset, OverlayCrop } from '../../../../lib/edit-document';
import { color, editor } from '../../../../theme/v2';
import { Press } from '../../../v2/Press';
import { tick } from '../haptics';
import { dragCrop, grabCrop } from './crop-frame';
import { CLIP_ASPECT, OverlayClip } from './ImageOverlayItem';
import { useOverlayImage } from './useOverlayImage';

/** Dark around the picture: room for a finger outside its sides, clear of the screen's own edge swipes. */
const PAD_X = 44;
const PAD_Y = 32;

export type OverlayCropperProps = {
  /** Only its crop is read: where the frame starts. */
  overlay: Pick<ImageOverlay, 'crop'>;
  asset: MediaAsset | null;
  /** A picture that is not a studio asset (a brief's overlay): its link and width over height, used as they are. */
  source?: { uri: string; aspect: number };
  /** The new crop, or null for the whole picture. */
  onDone: (crop: OverlayCrop | null) => void;
  onClose: () => void;
};

export function OverlayCropper({ overlay, asset, source, onDone, onClose }: OverlayCropperProps): JSX.Element {
  const insets = useSafeAreaInsets();
  const found = useOverlayImage(source ? null : asset);
  const uri = source ? source.uri : found.uri;
  const clip = !source && asset?.kind === 'video';
  const aspect = source ? source.aspect : clip && !(asset?.width && asset?.height) ? CLIP_ASPECT : found.aspect;
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  // The whole picture, as big as the screen allows.
  const pic = useMemo(() => {
    if (!area) return null;
    const maxW = Math.max(1, area.w - 2 * PAD_X);
    const maxH = Math.max(1, area.h - 2 * PAD_Y);
    const w = Math.min(maxW, maxH * aspect);
    return { w, h: w / aspect };
  }, [area, aspect]);
  const picW = pic?.w ?? 0;
  const picH = pic?.h ?? 0;
  // The picture sits in the middle of the area; a touch is read from its top left.
  const offX = area ? (area.w - picW) / 2 : 0;
  const offY = area ? (area.h - picH) / 2 : 0;

  // The frame's edges in px of the picture.
  const l = useSharedValue(0);
  const t = useSharedValue(0);
  const r = useSharedValue(0);
  const b = useSharedValue(0);
  // What the drag holds (crop-frame's bits); the thirds show while it holds something.
  const hold = useSharedValue(0);
  const l0 = useSharedValue(0);
  const t0 = useSharedValue(0);
  const r0 = useSharedValue(0);
  const b0 = useSharedValue(0);

  const start = overlay.crop ?? null;
  useEffect(() => {
    if (picW <= 0 || picH <= 0) return;
    l.value = (start?.x ?? 0) * picW;
    t.value = (start?.y ?? 0) * picH;
    r.value = ((start?.x ?? 0) + (start?.width ?? 1)) * picW;
    b.value = ((start?.y ?? 0) + (start?.height ?? 1)) * picH;
    // Laid out once per picture size; the crop it starts from does not change while this is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picW, picH]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin((e) => {
          hold.value = grabCrop(e.x - offX, e.y - offY, { l: l.value, t: t.value, r: r.value, b: b.value });
          l0.value = l.value;
          t0.value = t.value;
          r0.value = r.value;
          b0.value = b.value;
          if (hold.value !== 0) runOnJS(tick)();
        })
        .onUpdate((e) => {
          if (hold.value === 0) return;
          const next = dragCrop(hold.value, { l: l0.value, t: t0.value, r: r0.value, b: b0.value }, e.translationX, e.translationY, picW, picH);
          l.value = next.l;
          t.value = next.t;
          r.value = next.r;
          b.value = next.b;
        })
        .onFinalize(() => {
          hold.value = 0;
        }),
    [picW, picH, offX, offY, l, t, r, b, hold, l0, t0, r0, b0],
  );

  const frame = useAnimatedStyle(() => ({ left: l.value, top: t.value, width: Math.max(0, r.value - l.value), height: Math.max(0, b.value - t.value) }));
  const grid = useAnimatedStyle(() => ({ opacity: hold.value === 0 ? 0 : 1 }));
  const shadeTop = useAnimatedStyle(() => ({ height: t.value }));
  const shadeBottom = useAnimatedStyle(() => ({ top: b.value }));
  const shadeLeft = useAnimatedStyle(() => ({ top: t.value, height: Math.max(0, b.value - t.value), width: l.value }));
  const shadeRight = useAnimatedStyle(() => ({ top: t.value, height: Math.max(0, b.value - t.value), left: r.value }));

  const reset = () => {
    tick();
    l.value = 0;
    t.value = 0;
    r.value = picW;
    b.value = picH;
  };
  const done = () => {
    if (picW <= 0 || picH <= 0) return onClose();
    const crop = { x: l.value / picW, y: t.value / picH, width: (r.value - l.value) / picW, height: (b.value - t.value) / picH };
    onDone(crop.width > 0.995 && crop.height > 0.995 ? null : crop);
  };

  return (
    <View style={[StyleSheet.absoluteFill, styles.root, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View style={styles.bar}>
        <Press accessibilityRole="button" accessibilityLabel="Cancel" onPress={onClose} style={styles.side}>
          <Text style={styles.quiet}>Cancel</Text>
        </Press>
        <Press accessibilityRole="button" accessibilityLabel="Reset crop" onPress={reset} style={styles.side}>
          <Text style={styles.quiet}>Reset</Text>
        </Press>
        <Press accessibilityRole="button" accessibilityLabel="Done" onPress={done} style={styles.done}>
          <Text style={styles.doneText}>Done</Text>
        </Press>
      </View>
      <GestureDetector gesture={pan}>
        <View collapsable={false} style={styles.area} onLayout={(e) => setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
          {pic ? (
            // The picture never takes a touch (a playing recording's native view would swallow the drag): every finger goes to the frame.
            <View pointerEvents="none" style={{ width: pic.w, height: pic.h }}>
              <View style={StyleSheet.absoluteFill}>
                {uri && clip ? <OverlayClip uri={uri} /> : uri ? <Image source={{ uri }} resizeMode="cover" style={styles.fill} /> : <View style={[styles.fill, styles.placeholder]} />}
              </View>
              <Animated.View style={[styles.shade, styles.shadeAcross, { top: 0 }, shadeTop]} />
              <Animated.View style={[styles.shade, styles.shadeAcross, { bottom: 0 }, shadeBottom]} />
              <Animated.View style={[styles.shade, { left: 0 }, shadeLeft]} />
              <Animated.View style={[styles.shade, { right: 0 }, shadeRight]} />
              <Animated.View style={[styles.frame, frame]}>
                <Animated.View style={[StyleSheet.absoluteFill, grid]}>
                  <View style={[styles.third, styles.thirdV, { left: '33.33%' }]} />
                  <View style={[styles.third, styles.thirdV, { left: '66.66%' }]} />
                  <View style={[styles.third, styles.thirdH, { top: '33.33%' }]} />
                  <View style={[styles.third, styles.thirdH, { top: '66.66%' }]} />
                </Animated.View>
                <View style={[styles.sideRow, { top: -EDGE }]}>
                  <View style={styles.barH} />
                </View>
                <View style={[styles.sideRow, { bottom: -EDGE }]}>
                  <View style={styles.barH} />
                </View>
                <View style={[styles.sideCol, { left: -EDGE }]}>
                  <View style={styles.barV} />
                </View>
                <View style={[styles.sideCol, { right: -EDGE }]}>
                  <View style={styles.barV} />
                </View>
                <View style={[styles.corner, styles.tl]} />
                <View style={[styles.corner, styles.tr]} />
                <View style={[styles.corner, styles.bl]} />
                <View style={[styles.corner, styles.br]} />
              </Animated.View>
            </View>
          ) : null}
        </View>
      </GestureDetector>
    </View>
  );
}

const CORNER = 22;
const EDGE = 4;
const BAR = 34;

const styles = StyleSheet.create({
  root: { backgroundColor: editor.black, zIndex: 50 },
  bar: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14 },
  side: { height: 44, minWidth: 64, justifyContent: 'center' },
  quiet: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: editor.white },
  done: { height: 34, minWidth: 64, paddingHorizontal: 16, borderRadius: 999, backgroundColor: color.blue, alignItems: 'center', justifyContent: 'center' },
  doneText: { fontSize: 14, lineHeight: 18, fontWeight: '700', color: editor.white },
  area: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fill: { width: '100%', height: '100%' },
  placeholder: { backgroundColor: editor.w16 },
  shade: { position: 'absolute', backgroundColor: editor.k55 },
  shadeAcross: { left: 0, right: 0 },
  frame: { position: 'absolute', borderWidth: 1.5, borderColor: editor.white },
  third: { position: 'absolute', backgroundColor: editor.w45 },
  thirdV: { top: 0, bottom: 0, width: StyleSheet.hairlineWidth },
  thirdH: { left: 0, right: 0, height: StyleSheet.hairlineWidth },
  // The grab bars in the middle of each side: they say that side can be pulled.
  sideRow: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  sideCol: { position: 'absolute', top: 0, bottom: 0, justifyContent: 'center' },
  barH: { width: BAR, maxWidth: '40%', height: EDGE + 1, borderRadius: EDGE, backgroundColor: editor.white },
  barV: { height: BAR, maxHeight: '40%', width: EDGE + 1, borderRadius: EDGE, backgroundColor: editor.white },
  corner: { position: 'absolute', width: CORNER, height: CORNER, borderColor: editor.white },
  tl: { left: -EDGE, top: -EDGE, borderLeftWidth: EDGE, borderTopWidth: EDGE },
  tr: { right: -EDGE, top: -EDGE, borderRightWidth: EDGE, borderTopWidth: EDGE },
  bl: { left: -EDGE, bottom: -EDGE, borderLeftWidth: EDGE, borderBottomWidth: EDGE },
  br: { right: -EDGE, bottom: -EDGE, borderRightWidth: EDGE, borderBottomWidth: EDGE },
});
