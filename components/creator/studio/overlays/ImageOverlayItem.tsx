// One picture pop-up on the stage: centred at (x, y), `width` of the frame
// wide, aspect from the asset (or from its crop), rounded corners.
import { memo, useEffect, type JSX } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';

import { updateOverlay, type ImageOverlay, type MediaAsset } from '../../../../lib/edit-document';
import { useStudioStore } from '../../../../lib/studio-store';
import { usePlaybackRate } from '../timeline/playback-rate';
import { IMAGE_CORNER_RADIUS, IMAGE_SHADOW_ALPHA, IMAGE_SHADOW_BLUR, MAX_IMAGE_WIDTH, MIN_IMAGE_WIDTH } from './geometry';
import { applyGesture, dropOverlay, selectOverlay } from './overlay-actions';
import { useOverlayImage } from './useOverlayImage';
import { useStageGesture } from './useStageGesture';
import { color, editor } from '../../../../theme/v2';

const HIT_SLOP = 14;
/** The video's speed, on the recording's player. */
function setRate(p: VideoPlayer, rate: number): void {
  p.playbackRate = rate;
}

/** A recording this far from the video's own time is put back on it. */
const DRIFT_S = 0.35;
/** A phone screen recording is about this wide for its height. */
export const CLIP_ASPECT = 0.46;

/**
 * A feature screen recording: muted, under the same frame as a picture. On the video (`startMs` given) it keeps the
 * editor's time: it runs only while the video plays and, paused, sits on the frame the playhead is on, so nothing on
 * the stage moves while the button says paused. Without `startMs` (the crop screen) it simply loops.
 */
export function OverlayClip({ uri, style, startMs, sourceOffsetMs = 0 }: { uri: string; style?: StyleProp<ViewStyle>; startMs?: number; sourceOffsetMs?: number }): JSX.Element {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    if (startMs === undefined || useStudioStore.getState().playing) p.play();
  });
  useEffect(() => {
    if (startMs === undefined) return;
    const sourceTime = (ms: number) => {
      const at = (sourceOffsetMs + Math.max(0, ms - startMs)) / 1000;
      const length = player.duration;
      return length > 0 ? at % length : at;
    };
    const place = (ms: number) => {
      try {
        player.currentTime = sourceTime(ms);
      } catch {
        // Retry once the player has loaded the file.
      }
    };
    const follow = (playing: boolean, ms: number) => {
      try {
        // Mounted a moment before its clip so it is loaded by then: it waits on its first frame.
        if (playing && ms >= startMs) {
          place(ms);
          setRate(player, usePlaybackRate.getState().rate);
          player.play();
        } else {
          player.pause();
          place(ms);
        }
      } catch {
        // The player was let go with the overlay.
      }
    };
    /** While the video plays: started on time, at the video's speed, and put back when the playhead jumps. */
    const keep = (ms: number) => {
      try {
        if (ms < startMs) return;
        if (!player.playing) return follow(true, ms);
        const rate = usePlaybackRate.getState().rate;
        if (player.playbackRate !== rate) setRate(player, rate);
        const length = player.duration;
        const off = Math.abs(player.currentTime - sourceTime(ms));
        // Off by more than a blink, and not just the loop wrapping round.
        if (off > DRIFT_S && !(length > 0 && length - off < DRIFT_S)) place(ms);
      } catch {
        // The player was let go with the overlay.
      }
    };
    const sync = () => {
      const now = useStudioStore.getState();
      follow(now.playing, now.playheadMs);
    };
    // The first seek can precede the duration. Once ready, wrap long offsets
    // into the recording even if the editor is paused on the cut.
    const loaded = player.addListener('statusChange', ({ status }) => {
      if (status !== 'readyToPlay' || !(player.duration > 0)) return;
      loaded.remove();
      sync();
    });
    sync();
    const unsubscribe = useStudioStore.subscribe((state, prev) => {
      if (state.playing !== prev.playing) follow(state.playing, state.playheadMs);
      else if (state.playheadMs === prev.playheadMs) return;
      // Paused and scrubbed: the recording shows the frame under the playhead.
      else if (!state.playing) place(state.playheadMs);
      else keep(state.playheadMs);
    });
    return () => {
      unsubscribe();
      loaded.remove();
    };
  }, [player, startMs, sourceOffsetMs]);
  return <VideoView player={player} nativeControls={false} contentFit="cover" surfaceType="textureView" style={[styles.image, style]} pointerEvents="none" />;
}

export type ImageOverlayItemProps = {
  overlay: ImageOverlay;
  asset: MediaAsset | null;
  stageWidth: number;
  stageHeight: number;
  selected: boolean;
  /** Loading ahead of its clip: mounted, not seen and not touched. */
  early?: boolean;
};

export const ImageOverlayItem = memo(function ImageOverlayItem(props: ImageOverlayItemProps): JSX.Element {
  const { overlay, asset, stageWidth, stageHeight, selected, early = false } = props;
  const { uri, aspect: measured } = useOverlayImage(asset);
  const clip = asset?.kind === 'video';
  const whole = clip && !(asset?.width && asset?.height) ? CLIP_ASPECT : measured;
  const crop = overlay.crop ?? null;
  // Cropped, the card is the shape of the part that shows and the file is laid out behind it, bigger, so that part fills it.
  const aspect = crop ? (whole * crop.width) / crop.height : whole;
  const cardWidth = stageWidth * overlay.width;
  const cardHeight = cardWidth / aspect;
  const radius = stageWidth * IMAGE_CORNER_RADIUS;
  const media = crop
    ? { position: 'absolute' as const, width: cardWidth / crop.width, height: cardHeight / crop.height, left: (-crop.x * cardWidth) / crop.width, top: (-crop.y * cardHeight) / crop.height }
    : undefined;

  const { gesture, itemStyle } = useStageGesture({
    x: overlay.x,
    y: overlay.y,
    size: overlay.width,
    stageWidth,
    stageHeight,
    minRatio: MIN_IMAGE_WIDTH / overlay.width,
    maxRatio: MAX_IMAGE_WIDTH / overlay.width,
    onMove: (x, y) => applyGesture((doc) => updateOverlay(doc, overlay.id, { x, y })),
    onScale: (ratio, x, y) =>
      applyGesture((doc) => updateOverlay(doc, overlay.id, { width: overlay.width * ratio, x, y })),
    selected,
    id: overlay.id,
    onTap: () => selectOverlay(overlay.id),
    onDrop: () => dropOverlay(overlay.id),
  });

  return (
    <View style={[StyleSheet.absoluteFill, styles.layer, early ? { opacity: 0 } : null]} pointerEvents={early ? 'none' : 'box-none'}>
      <GestureDetector gesture={gesture}>
        <Animated.View
          hitSlop={HIT_SLOP}
          accessibilityRole="button"
          accessibilityLabel="Picture"
          accessibilityState={{ selected }}
          style={[{ width: cardWidth, height: cardHeight, borderRadius: radius, boxShadow: `0 0 ${stageWidth * IMAGE_SHADOW_BLUR}px rgba(0,0,0,${IMAGE_SHADOW_ALPHA})` }, itemStyle]}
        >
          <View style={[styles.image, { borderRadius: radius, overflow: 'hidden' }]}>
            {uri && clip ? (
              <OverlayClip uri={uri} style={media} startMs={overlay.startMs} sourceOffsetMs={overlay.sourceOffsetMs} />
            ) : uri ? (
              <Image source={{ uri }} resizeMode="cover" style={[styles.image, media]} />
            ) : (
              <View style={[styles.image, styles.placeholder]} />
            )}
          </View>
          {selected ? <View style={styles.selectedOutline} pointerEvents="none" /> : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
});

const styles = StyleSheet.create({
  layer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    backgroundColor: editor.w16,
  },
  selectedOutline: {
    position: 'absolute',
    top: -5,
    bottom: -5,
    left: -5,
    right: -5,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: color.white,
  },
});
