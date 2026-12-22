// The 9:16 preview frame: player underneath (native composition on iOS when
// every clip is a file on this phone, expo-video otherwise), image cells over it, then the caller's overlay
// layer. A tap on the frame lets go of a selected overlay, else toggles
// playback. Drives playheadMs and playing in the store. In watch mode a finger
// held on the frame plays at double speed until it lifts.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState, type JSX, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { stagePinchGesture, useStagePinch } from '../overlays/stage-pinch';
import { usePlaybackRate } from './playback-rate';
import Animated, { runOnJS } from 'react-native-reanimated';

import { localMedia } from '../../../../lib/clip-cache';
import { documentDurationMs, type VideoDocument } from '../../../../lib/edit-document';
import { useStudioStore } from '../../../../lib/studio-store';
import { isVideoEditorAvailable } from '../../../../modules/video-editor';
import { FrameFit } from '../../slides/FrameFit';
import { useEvent } from '../../editor/useEvent';
import { FallbackStagePlayer } from './FallbackStagePlayer';
import { ImageCells } from './ImageCells';
import { NativeStagePlayer } from './NativeStagePlayer';
import { clamp } from './geometry';
import { useClipZoom } from './useClipZoom';
import { editor } from '../../../../theme/v2';

export type VideoStageHandle = { seekTo(ms: number): void };

export type VideoStageProps = { doc: VideoDocument; children?: ReactNode; /** The editing tools are put away: the video is only watched. */ watch?: boolean };

const NATIVE = Platform.OS === 'ios' && isVideoEditorAvailable();

/**
 * Which player the stage uses. The native composition needs every clip as a file here; a post opened before its clips
 * have landed streams them instead of waiting. It is settled when the stage opens: a swap half way would blink.
 */
function useNativeStage(doc: VideoDocument): boolean {
  const { assets, blocks } = doc;
  const used = blocks.flatMap((b) => b.cells.map((c) => c.assetId)).join('|');
  const here = useMemo(() => {
    const ids = new Set(used.split('|'));
    return NATIVE && assets.every((a) => a.kind !== 'video' || !ids.has(a.id) || !a.storagePath || localMedia(a) !== null);
  }, [assets, used]);
  const [opened] = useState(here);
  return opened && here;
}

/** This close to the end counts as the end: Play starts over instead of playing nothing. */
export const END_SLACK_MS = 60;

/** Play from where the playhead is, or from the start when it sits at the end; pause when playing. */
export function togglePlayback(): void {
  const store = useStudioStore.getState();
  const total = store.document?.format === 'video' ? documentDurationMs(store.document) : 0;
  if (total === 0) return;
  if (store.playing) {
    store.setPlaying(false);
    return;
  }
  if (store.playheadMs >= total - END_SLACK_MS) store.setPlayhead(0);
  store.setPlaying(true);
}

export const VideoStage = forwardRef<VideoStageHandle, VideoStageProps>(function VideoStage(
  props,
  ref,
): JSX.Element {
  const { doc, children, watch = false } = props;
  const playing = useStudioStore((s) => s.playing);
  const setPlayhead = useStudioStore((s) => s.setPlayhead);
  const totalMs = documentDurationMs(doc);
  const native = useNativeStage(doc);
  const [card, setCard] = useState<{ w: number; h: number } | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      seekTo(ms: number) {
        setPlayhead(clamp(ms, 0, totalMs));
      },
    }),
    [setPlayhead, totalMs],
  );

  const onTap = useEvent(() => {
    const store = useStudioStore.getState();
    if (store.selection?.kind === 'overlay') store.select(null);
    else togglePlayback();
  });
  const tap = useMemo(
    () =>
      Gesture.Tap()
        .maxDuration(300)
        .onEnd((_e, success) => {
          if (success) runOnJS(onTap)();
        }),
    [onTap],
  );
  // Two fingers anywhere on the video size the selected text or picture.
  const pinchTarget = useStagePinch((st) => st.target);
  const { gesture: clipZoom, mediaStyle, preview } = useClipZoom(doc, card?.w ?? 0, card?.h ?? 0, watch);
  // Watching: a finger held on the video plays it at double speed until it lifts.
  const onHold = useEvent((on: boolean) => {
    const store = useStudioStore.getState();
    usePlaybackRate.getState().setRate(on ? 2 : 1);
    if (on && !store.playing) togglePlayback();
  });
  const hold = useMemo(
    () =>
      Gesture.LongPress()
        .enabled(watch)
        .minDuration(220)
        .maxDistance(10000)
        .onStart(() => {
          runOnJS(onHold)(true);
        })
        .onEnd(() => {
          runOnJS(onHold)(false);
        }),
    [watch, onHold],
  );
  useEffect(() => () => usePlaybackRate.getState().setRate(1), []);
  const gesture = useMemo(() => Gesture.Race(clipZoom, stagePinchGesture(pinchTarget), hold, tap), [clipZoom, pinchTarget, hold, tap]);

  return (
    <FrameFit style={styles.area} frameStyle={styles.card}>
      <GestureDetector gesture={gesture}>
        <View
          accessibilityLabel={playing ? 'Pause preview' : 'Play preview'}
          onLayout={(e) => setCard({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
          style={StyleSheet.absoluteFill}
        >
          <Animated.View style={[StyleSheet.absoluteFill, mediaStyle]} pointerEvents="none">
            {native ? <NativeStagePlayer doc={preview} /> : <FallbackStagePlayer doc={preview} stageWidth={card?.w ?? 0} stageHeight={card?.h ?? 0} />}
            {card ? <ImageCells doc={preview} stageWidth={card.w} stageHeight={card.h} /> : null}
          </Animated.View>
          {children ? (
            <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
              {children}
            </View>
          ) : null}
        </View>
      </GestureDetector>
    </FrameFit>
  );
});

const styles = StyleSheet.create({
  area: { flex: 1, minHeight: 0, marginHorizontal: 24, marginTop: 4, marginBottom: 2 },
  card: { borderRadius: 14, overflow: 'hidden', backgroundColor: editor.stage },
});
