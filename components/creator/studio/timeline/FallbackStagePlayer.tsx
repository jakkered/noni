// Android, Expo Go and any build without the native module: expo-video plays
// cell 0 of the block under the playhead at its speed; splits show one cell
// and image blocks run on the clock alone. A clip whose local file is gone
// plays from its upload. Preview only; the server render is exact.
//
// One clock owns the playhead while the video plays (transport.ts). Two
// players take turns under it. The one in front plays its clip; the other
// rests on the first frame of the clip the next cut goes to, and is started,
// silent and out of sight, a moment before that cut. At the cut the picture
// and sound are switched directly. The players never move the playhead: one
// that is late, early or in the wrong place is put right against the clock,
// so the playhead and the timeline run at one steady speed through every cut.
// Clips that carry straight on in the same file stay on one player and are
// not a cut at all.
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { localMedia, signMedia } from '../../../../lib/clip-cache';
import { assetById, blockRanges, documentDurationMs, type VideoDocument } from '../../../../lib/edit-document';
import { useStudioStore } from '../../../../lib/studio-store';
import { Transport, type Live } from './player-transport';
import { slotPlan, type Job } from './transport';

type Take = { id: string; localUri: string | null; storagePath: string | null };

/**
 * Where each take plays from: the file on this phone, else a link to its upload. A take that started on its link
 * stays on it when its file lands, so nothing under a playing video is loaded twice.
 */
function useTakeUris(takes: readonly Take[]): ReadonlyMap<string, string> {
  const [signed, setSigned] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => {
    let alive = true;
    for (const take of takes) {
      const path = take.storagePath;
      if (!path) continue;
      const here = localMedia(take);
      // A file that landed since the takes were last worked out is handed over like a link would be.
      (here ? Promise.resolve(here) : signMedia(path))
        .then((url) => {
          if (alive) setSigned((all) => (all[path] ? all : { ...all, [path]: url }));
        })
        // No signed URL means no preview frame; the clip itself is untouched.
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, [takes]);
  return useMemo(() => {
    const out = new Map<string, string>();
    for (const take of takes) {
      const uri = (take.storagePath ? signed[take.storagePath] : undefined) ?? localMedia(take);
      if (uri) out.set(take.id, uri);
    }
    return out;
  }, [takes, signed]);
}

function setUp(p: VideoPlayer): void {
  p.loop = false;
  p.timeUpdateEventInterval = 0;
  // Play means play now: no holding back to fill a buffer first.
  p.bufferOptions = { waitsToMinimizeStalling: false };
}

export function FallbackStagePlayer(props: { doc: VideoDocument }): JSX.Element | null {
  const { doc } = props;
  const totalMs = documentDurationMs(doc);
  const ranges = useMemo(() => blockRanges(doc), [doc]);
  /** Files a player could not open. Their clips run on the clock like a picture, so playback never hangs on one. */
  const [broken, setBroken] = useState<readonly string[]>([]);
  const onBroken = useCallback((id: string) => setBroken((all) => (all.includes(id) ? all : [...all, id])), []);

  // Only what the players need: a text moved or a caption edited leaves all of this as it was.
  const clipKey = useMemo(
    () =>
      JSON.stringify(
        ranges.map((r) => {
          const cell = r.block.cells[0];
          const asset = cell ? assetById(doc, cell.assetId) : null;
          if (!cell || asset?.kind !== 'video') return [r.startMs, r.endMs];
          return [r.startMs, r.endMs, asset.id, asset.localUri, asset.storagePath, cell.inMs, cell.speed, cell.muted];
        }),
      ),
    [doc, ranges],
  );
  const clips = useMemo(() => {
    const rows = JSON.parse(clipKey) as [number, number, string?, (string | null)?, (string | null)?, number?, number?, boolean?][];
    return rows.map(([startMs, endMs, id, localUri, storagePath, inMs, speed, muted]) => ({
      span: { startMs, endMs },
      take: id === undefined ? null : { id, localUri: localUri ?? null, storagePath: storagePath ?? null },
      inMs: inMs ?? 0,
      speed: speed ?? 1,
      muted: muted ?? false,
    }));
  }, [clipKey]);
  const takes = useMemo(() => {
    const seen = new Map<string, Take>();
    for (const c of clips) if (c.take && !seen.has(c.take.id)) seen.set(c.take.id, c.take);
    return [...seen.values()];
  }, [clips]);
  const uris = useTakeUris(takes);

  const live = useMemo<Live>(() => {
    const jobs = clips.map((c): Job | null => {
      const uri = c.take && !broken.includes(c.take.id) ? uris.get(c.take.id) : undefined;
      if (!c.take || !uri) return null;
      return { take: { id: c.take.id, uri }, seg: { startMs: c.span.startMs, endMs: c.span.endMs, inMs: c.inMs, speed: c.speed, muted: c.muted } };
    });
    return { jobs, plan: slotPlan(jobs), spans: clips.map((c) => c.span), totalMs };
  }, [clips, uris, broken, totalMs]);

  const p0 = useVideoPlayer(null, setUp);
  const p1 = useVideoPlayer(null, setUp);
  /** Which player's picture is in front. Set straight from a cut. */
  const front = useSharedValue<number>(0);
  const held = useRef<Transport | null>(null);

  // The clips changed, a file got its address, or the players were made again.
  useLayoutEffect(() => {
    if (!held.current) held.current = new Transport([p0, p1], front, onBroken);
    const transport = held.current;
    transport.setPlayers([p0, p1]);
    transport.live = live;
    transport.refresh();
  }, [live, p0, p1, front, onBroken]);

  useEffect(() => {
    const unsubscribe = useStudioStore.subscribe((state, prev) => {
      const transport = held.current;
      if (!transport) return;
      if (state.playing !== prev.playing) {
        if (state.playing) transport.play(state.playheadMs);
        else transport.pause(state.playheadMs);
        return;
      }
      // A playhead change that did not come from the clock is a seek.
      if (state.playheadMs === prev.playheadMs || state.playheadMs === transport.emitted) return;
      if (state.playing) transport.play(state.playheadMs);
      else transport.park(state.playheadMs);
    });
    return () => {
      unsubscribe();
      held.current?.stop();
    };
  }, []);

  useEffect(() => {
    const subs = ([p0, p1] as const).map((player, n) =>
      player.addListener('statusChange', (e) => {
        if (e.status === 'error') held.current?.failed(n as 0 | 1);
      }),
    );
    return () => subs.forEach((s) => s.remove());
  }, [p0, p1]);

  // The second player sits on top and shows only while its picture is the one in front.
  const second = useAnimatedStyle(() => ({ opacity: front.get() === 1 ? 1 : 0 }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <VideoView player={p0} nativeControls={false} contentFit="cover" style={styles.fill} />
      </View>
      <Animated.View style={[StyleSheet.absoluteFill, second]} pointerEvents="none">
        <VideoView player={p1} nativeControls={false} contentFit="cover" style={styles.fill} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
});
