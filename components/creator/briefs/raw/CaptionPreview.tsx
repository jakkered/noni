// Captions on the phone preview, from the words Edit my video heard. The
// render burns its own from the same audio; this draws them the way it does
// (ffmpegText.ts and the SUBTITLE_* constants in renderAdapter.ts): TikTok
// Sans 600 at 3.6% of the width, white with the classic black outline, at
// most two balanced lines inside 62% of the width, the block centred on
// subtitles.y.
//
// Captions that are on always show something. While the video is paused
// between two lines (or before the first word) the next line shows, dimmed,
// so it is plain that captions are there. Before the words are in, a small
// line says they are on their way, could not be heard, or that nobody speaks.
// In the editor a tap on a line opens it for typing, and what is typed shows
// here at once.
import { memo, useMemo, type JSX } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

import { captionAt } from '../../../../lib/auto-edit';
import { editableLines } from '../../../../lib/caption-edit';
import { useCaptionStatus, type CaptionStatus } from '../../../../lib/caption-status';
import type { VideoDocument } from '../../../../lib/edit-document';
import { wrapCaptionLines } from '../../../../lib/overlay-text-metrics';
import { useStudioStore } from '../../../../lib/studio-store';
import { useCaptionUi } from '../../studio/captions/caption-ui-store';
import { useEvent } from '../../editor/useEvent';
import { OutlinedText } from '../../../ui/OutlinedText';
import { overlayTextStyle } from '../../../ui/OverlayTextBox';

/** Mirrors SUBTITLE_FONT_SIZE_VMIN, SUBTITLE_WIDTH and SUBTITLE_LINES on the server. */
const SIZE = 0.036;
const WIDTH = 0.62;
const LINES = 2;

const SAYS: Partial<Record<CaptionStatus, string>> = {
  getting: 'Getting captions',
  failed: 'Captions could not be heard',
  none: 'No speech heard',
};

export const CaptionPreview = memo(function CaptionPreview({ doc, width, height, editable = false }: { doc: VideoDocument; width: number; height: number; /** A tap on a line opens it for typing. */ editable?: boolean }): JSX.Element | null {
  const lines = useMemo(() => editableLines(doc), [doc]);
  const draft = useCaptionUi((s) => s.draft);
  const playheadMs = useStudioStore((s) => s.playheadMs);
  const playing = useStudioStore((s) => s.playing);
  const status = useCaptionStatus((s) => s.status);
  const openLine = useEvent(() => {
    const store = useStudioStore.getState();
    const at = captionAt(lines, store.playheadMs) ?? lines.find((l) => l.startMs >= store.playheadMs) ?? lines[lines.length - 1];
    if (!at) return;
    store.setPlaying(false);
    store.setPlayhead(at.startMs);
    useCaptionUi.getState().open(at.startMs);
  });
  const tap = useMemo(
    () =>
      Gesture.Tap()
        .maxDuration(300)
        .onEnd((_e, ok) => {
          if (ok) runOnJS(openLine)();
        }),
    [openLine],
  );
  if (!doc.subtitles.enabled || width <= 0) return null;
  const now = captionAt(lines, playheadMs);
  // Paused where nobody speaks: the line that comes next (or the last one), dimmed.
  const near = now ?? (playing ? null : lines.find((l) => l.startMs >= playheadMs) ?? lines[lines.length - 1] ?? null);
  if (!near) {
    const says = lines.length === 0 ? SAYS[status] : undefined;
    if (!says) return null;
    return (
      <View pointerEvents="none" style={[styles.wrap, { top: height * doc.subtitles.y }]}>
        <View style={styles.note}>
          <Text allowFontScaling={false} numberOfLines={1} style={[styles.noteText, { fontSize: Math.max(11, width * 0.032) }]}>
            {says}
          </Text>
        </View>
      </View>
    );
  }
  const fontSize = width * SIZE;
  // What is being typed on this line, before it is written.
  const said = draft && draft.id === near.id ? draft.text : near.text;
  const wrapped = wrapCaptionLines(said, WIDTH / SIZE, 'condensed').slice(0, LINES);
  const words = <OutlinedText text={wrapped.join('\n')} fontSize={fontSize} color="#FFFFFF" style={overlayTextStyle(fontSize, false)} />;
  return (
    <View pointerEvents={editable ? 'box-none' : 'none'} style={[styles.wrap, { top: height * doc.subtitles.y, opacity: now ? 1 : 0.5 }]}>
      {editable ? (
        <GestureDetector gesture={tap}>
          <View accessibilityRole="button" accessibilityLabel="Edit caption" hitSlop={12} collapsable={false}>
            {words}
          </View>
        </GestureDetector>
      ) : (
        words
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  // Zero tall at subtitles.y with its content centred on it, so one line and two both sit where the render puts them.
  wrap: { position: 'absolute', left: 0, right: 0, height: 0, alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
  note: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.55)' },
  noteText: { fontWeight: '600', color: '#FFFFFF' },
});
