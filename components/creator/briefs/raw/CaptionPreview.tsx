// Captions use the same source words, size, balanced wrap and position as the render.
// Paused between lines, show the next line dimmed so it can still be corrected.
import { memo, useMemo, type JSX } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { captionAt, captionLines, nearbyCaption, outputWords } from '../../../../lib/auto-edit';
import type { VideoDocument } from '../../../../lib/edit-document';
import { wrapCaptionLines } from '../../../../lib/overlay-text-metrics';
import { useStudioStore } from '../../../../lib/studio-store';
import { OutlinedText } from '../../../ui/OutlinedText';
import { overlayTextStyle } from '../../../ui/OverlayTextBox';
import { useOverlayUi } from '../../studio/overlays/overlay-ui-store';

const SIZE = 0.036;
const WIDTH = 0.62;
const LINES = 2;
const HIT_HEIGHT = 44;

type Props = { doc: VideoDocument; width: number; height: number; onEdit?: () => void };

export const CaptionPreview = memo(function CaptionPreview({ doc, width, height, onEdit }: Props): JSX.Element | null {
  const { blocks, autoEdit, subtitles } = doc;
  const lines = useMemo(() => subtitles.enabled ? captionLines(outputWords({ blocks, autoEdit })) : [], [subtitles.enabled, blocks, autoEdit]);
  // Only draw again when the line changes, not at every tick of playback.
  const now = useStudioStore((s) => captionAt(lines, s.playheadMs));
  const near = useStudioStore((s) => s.playing ? null : nearbyCaption(lines, s.playheadMs));
  const draft = useOverlayUi((s) => s.captionDraft);
  const text = draft ?? now?.text ?? near?.text;
  const tap = useMemo(() => Gesture.Tap().runOnJS(true).onEnd((_e, ok) => { if (ok) onEdit?.(); }), [onEdit]);
  if (!subtitles.enabled || !text || width <= 0) return null;
  const fontSize = width * SIZE;
  const wrapped = wrapCaptionLines(text, WIDTH / SIZE, 'condensed').slice(0, LINES);
  const caption = (
    <View
      pointerEvents={onEdit ? 'auto' : 'none'}
      accessible={!!onEdit}
      accessibilityRole={onEdit ? 'button' : undefined}
      accessibilityLabel={onEdit ? 'Edit caption' : undefined}
      onAccessibilityTap={onEdit}
      style={[styles.wrap, { top: height * subtitles.y - HIT_HEIGHT / 2, opacity: now || draft !== null ? 1 : 0.5 }]}>
      <OutlinedText text={wrapped.join('\n')} fontSize={fontSize} color="#FFFFFF" style={overlayTextStyle(fontSize, false)} />
    </View>
  );
  return onEdit ? <GestureDetector gesture={tap}>{caption}</GestureDetector> : caption;
});

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: '14%', right: '14%', height: HIT_HEIGHT, alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
});
