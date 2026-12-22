// The whole edit, played from its clips: every clip in order, its words,
// pictures and captions, exactly where the finished video stands. Review shows
// this whenever the finished video is not there yet, which is right after the
// creator sends and right after a manager saves, so nobody waits on a render.
import { memo, useEffect, useMemo, useState, type JSX } from 'react';
import { StyleSheet, View } from 'react-native';

import { documentDurationMs, type VideoDocument } from '../../../../../lib/edit-document';
import { useTakeCaptions } from '../../../../../lib/caption-status';
import { useStudioStore } from '../../../../../lib/studio-store';
import { OverlayLayer } from '../../../../creator/studio/overlays/OverlayLayer';
import { FallbackStagePlayer } from '../../../../creator/studio/timeline/FallbackStagePlayer';
import { ImageCells } from '../../../../creator/studio/timeline/ImageCells';
import { togglePlayback } from '../../../../creator/studio/timeline/VideoStage';

export type EditPreviewState = {
  /** The edit as this phone plays it, or null when there is none to play. */
  doc: VideoDocument | null;
  playing: boolean;
  time: number;
  duration: number;
  setPlaying: (on: boolean) => void;
  toggle: () => void;
  seek: (sec: number) => void;
};

/** The clock ticks every 30 ms; the scrubber only needs tenths. */
const TENTH_MS = 100;

/**
 * Puts the sent edit in the studio store, which the stage plays from, and answers with the same controls the review
 * player has. `sent` null puts it away. An unsaved edit already in the store is left alone and nothing previews.
 */
export function useEditPreview(
  sent: VideoDocument | null,
  submissionId: string | undefined,
  assignmentId: string | null,
  /** How it starts; read once, when the edit is put on. */
  start: { autoplay: boolean; atMs: number },
): EditPreviewState {
  const owner = sent && submissionId ? `preview:${submissionId}` : null;
  const key = useMemo(() => (sent ? JSON.stringify(sent) : ''), [sent]);

  useEffect(() => {
    if (!owner || !key) return;
    const store = useStudioStore.getState();
    if (store.dirty && store.ownerId !== owner) return;
    store.load(JSON.parse(key) as VideoDocument, owner);
    if (start.atMs > 0) store.setPlayhead(start.atMs);
    if (start.autoplay) store.setPlaying(true);
    return () => {
      const now = useStudioStore.getState();
      if (now.ownerId === owner) now.setPlaying(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the start is read once, when the edit is put on
  }, [owner, key]);

  const doc = useStudioStore((s) => (owner !== null && s.ownerId === owner && s.document?.format === 'video' ? s.document : null));
  useTakeCaptions(assignmentId, doc, undefined, owner);
  const playing = useStudioStore((s) => doc !== null && s.playing);
  const time = useStudioStore((s) => (doc !== null ? (Math.floor(s.playheadMs / TENTH_MS) * TENTH_MS) / 1000 : 0));
  return useMemo(
    () => ({
      doc,
      playing,
      time,
      duration: doc ? documentDurationMs(doc) / 1000 : 0,
      setPlaying: (on) => {
        if (on !== useStudioStore.getState().playing) togglePlayback();
      },
      toggle: togglePlayback,
      seek: (sec) => useStudioStore.getState().setPlayhead(sec * 1000),
    }),
    [doc, playing, time],
  );
}

export const EditPreview = memo(function EditPreview({ doc }: { doc: VideoDocument }): JSX.Element {
  const [band, setBand] = useState<{ w: number; h: number } | null>(null);
  // The finished video fills the band and is cut at its edges; the 9:16 frame here is laid out the same way.
  const w = band ? Math.max(band.w, (band.h * 9) / 16) : 0;
  const h = (w * 16) / 9;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.band]} onLayout={(e) => setBand({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {band ? (
        <View style={{ position: 'absolute', width: w, height: h, left: (band.w - w) / 2, top: (band.h - h) / 2 }}>
          <FallbackStagePlayer doc={doc} stageWidth={w} stageHeight={h} />
          <ImageCells doc={doc} stageWidth={w} stageHeight={h} />
          <OverlayLayer doc={doc} stageWidth={w} stageHeight={h} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  band: { overflow: 'hidden' },
});
