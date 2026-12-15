// Everything popped over the video at the playhead: text boxes and pictures,
// each its own gesture. While one is dragged the layer shows where it is
// safe: the feed's buttons fade in so nothing lands under them, a line marks
// each centre it snaps to, and a bin waits at the bottom. The text being
// typed on leaves the stage for the text studio.
import { memo, useEffect, useMemo, type JSX } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { assetById, overlaysAt, type VideoDocument } from '../../../../lib/edit-document';
import { useStudioStore } from '../../../../lib/studio-store';
import { editor } from '../../../../theme/v2';
import { Icon } from '../../../v2/Icon';
import { CaptionPreview } from '../../briefs/raw/CaptionPreview';
import { TikTokChrome } from '../../v2/story/TikTokChrome';
import { ImageOverlayItem } from './ImageOverlayItem';
import { useOverlayUi } from './overlay-ui-store';
import { TextOverlayItem } from './TextOverlayItem';
import { TextStudio } from './TextStudio';

export type OverlayLayerProps = {
  doc: VideoDocument;
  stageWidth: number;
  stageHeight: number;
  /** Draw the captions from the words Edit my video heard. */
  captions?: boolean;
  /** Only watched: nothing on the video opens for typing. */
  still?: boolean;
};

/** The feed's buttons, the centre lines and the bin: only there while something is dragged. */
function DragGuides({ stageWidth }: { stageWidth: number }): JSX.Element {
  const dragging = useOverlayUi((s) => s.dragging);
  const guideV = useOverlayUi((s) => s.guideV);
  const guideH = useOverlayUi((s) => s.guideH);
  const overBin = useOverlayUi((s) => s.overBin);
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.set(withTiming(dragging ? 1 : 0, { duration: 160 }));
  }, [dragging, shown]);
  const chrome = useAnimatedStyle(() => ({ opacity: shown.get() * 0.5 }));
  const bin = useAnimatedStyle(() => ({ opacity: shown.get() }));
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Animated.View style={[StyleSheet.absoluteFill, chrome]}>
        <TikTokChrome caption="" width={stageWidth} bare />
      </Animated.View>
      <View style={[styles.guideV, { opacity: guideV ? 1 : 0 }]} />
      <View style={[styles.guideH, { opacity: guideH ? 1 : 0 }]} />
      <Animated.View style={[styles.binWrap, bin]}>
        <View style={[styles.bin, overBin ? styles.binOn : null]}>
          <Icon name="delete" size={22} color={editor.white} />
        </View>
      </Animated.View>
    </View>
  );
}

/** How long before its clip a screen recording is mounted. */
const EARLY_MS = 1200;

export const OverlayLayer = memo(function OverlayLayer(props: OverlayLayerProps): JSX.Element {
  const { doc, stageWidth, stageHeight, captions = false, still = false } = props;
  // Which overlays are up, not the playhead itself: while the video plays this layer only draws again when one comes or goes.
  const liveKey = useStudioStore((s) => overlaysAt(doc, s.playheadMs).map((o) => o.id).join('|'));
  // A screen recording about to come up is mounted a second early, unseen, so it is loaded when its clip starts.
  const earlyKey = useStudioStore((s) =>
    doc.overlays
      .filter((o) => o.kind === 'image' && s.playheadMs < o.startMs && s.playheadMs >= o.startMs - EARLY_MS && assetById(doc, o.assetId)?.kind === 'video')
      .map((o) => o.id)
      .join('|'),
  );
  const selection = useStudioStore((s) => s.selection);
  const editingId = useOverlayUi((s) => s.editingOverlayId);
  const selectedId = selection?.kind === 'overlay' ? selection.overlayId : null;
  const editing = doc.overlays.find((o) => o.id === editingId);
  // The render composites every picture first, then the captions, then the text, whatever order they were added in.
  const live = useMemo(() => {
    const ids = new Set([...liveKey.split('|'), ...earlyKey.split('|')]);
    return doc.overlays.filter((o) => ids.has(o.id));
  }, [doc, liveKey, earlyKey]);
  const early = useMemo(() => new Set(earlyKey.split('|')), [earlyKey]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <DragGuides stageWidth={stageWidth} />
      {live.map((overlay) =>
        overlay.kind === 'image' ? (
          <ImageOverlayItem
            key={overlay.id}
            overlay={overlay}
            asset={assetById(doc, overlay.assetId)}
            stageWidth={stageWidth}
            stageHeight={stageHeight}
            selected={overlay.id === selectedId}
            early={early.has(overlay.id)}
          />
        ) : null,
      )}
      {/* On as soon as captions are: before the words are in, the preview says they are on their way. */}
      {captions || doc.subtitles.enabled ? <CaptionPreview doc={doc} width={stageWidth} height={stageHeight} editable={!still} /> : null}
      {live.map((overlay) =>
        overlay.kind === 'text' && overlay.id !== editingId && !early.has(overlay.id) ? (
          <TextOverlayItem key={overlay.id} overlay={overlay} stageWidth={stageWidth} stageHeight={stageHeight} selected={overlay.id === selectedId} />
        ) : null,
      )}
      {editing?.kind === 'text' ? <TextStudio key={editing.id} overlay={editing} stageWidth={stageWidth} /> : null}
    </View>
  );
});

const styles = StyleSheet.create({
  guideV: { position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1.5, marginLeft: -0.75, backgroundColor: editor.guide },
  guideH: { position: 'absolute', top: '50%', left: 0, right: 0, height: 1.5, marginTop: -0.75, backgroundColor: editor.guide },
  binWrap: { position: 'absolute', left: 0, right: 0, bottom: 12, alignItems: 'center' },
  bin: { width: 46, height: 46, borderRadius: 999, backgroundColor: editor.k55, alignItems: 'center', justifyContent: 'center' },
  binOn: { backgroundColor: editor.tiktok, transform: [{ scale: 1.15 }] },
});
