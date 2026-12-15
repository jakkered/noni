// iOS preview: the native composition plays the document 1:1 (image cells
// hold their time with empty ranges), so native time is store time. The
// store playhead is the single source of truth; a change that did not come
// from the player is a seek request (scrub, overlay tap, seekTo).
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { StyleSheet } from 'react-native';

import { documentDurationMs, type VideoDocument } from '../../../../lib/edit-document';
import { useStudioStore } from '../../../../lib/studio-store';
import { localMedia } from '../../../../lib/clip-cache';
import {
  VideoEditorPreview,
  hasNativeVideo,
  toNativeBlockTimeline,
  type PreviewErrorEvent,
  type PreviewTimeEvent,
  type VideoEditorPreviewHandle,
} from '../../../../modules/video-editor';
import { usePlaybackRate } from './playback-rate';
import { useJsClock, useThrottledValue } from './useJsClock';
import { toast } from '../../../v2/Toast';

const REBUILD_THROTTLE_MS = 80;
/** Scrub seeks are imprecise; a frame accurate seek follows once the hand rests. */
const PRECISE_SEEK_DELAY_MS = 140;
/** Playing with no new frame for this long is a stall: the player stopped on its own (most often at a cut). */
const STALL_MS = 350;
const STALL_CHECK_MS = 100;
/** After this many restarts in a row with no frame, the button is told the truth: paused. */
const STALL_TRIES = 8;
/** This close to the end, a stall is the end. */
const END_SLACK_MS = 60;

export function NativeStagePlayer(props: { doc: VideoDocument }): JSX.Element | null {
  const { doc } = props;
  const viewRef = useRef<VideoEditorPreviewHandle>(null);
  const playing = useStudioStore((s) => s.playing);
  const setPlayhead = useStudioStore((s) => s.setPlayhead);
  const setPlaying = useStudioStore((s) => s.setPlaying);
  const rate = usePlaybackRate((s) => s.rate);

  // Each take as it is on this phone now: iOS moves the app's folder on an update, and a stored path goes stale.
  const assets = doc.assets;
  const here = useMemo(() => assets.map((a) => (a.kind === 'video' ? { ...a, localUri: localMedia(a) } : a)), [assets]);
  // The player is only handed a new timeline when what it plays changed: a text moved or resized on the document
  // leaves the clips as they were, and must never make the player rebuild.
  const built = useMemo(() => toNativeBlockTimeline({ ...doc, assets: here }), [doc, here]);
  const builtKey = useMemo(() => JSON.stringify(built), [built]);
  const timeline = useMemo(() => JSON.parse(builtKey) as typeof built, [builtKey]);
  const shown = useThrottledValue(timeline, REBUILD_THROTTLE_MS);
  const hasVideo = hasNativeVideo(shown);
  const totalMs = documentDurationMs(doc);
  useJsClock(!hasVideo, totalMs);

  const lastEmitted = useRef(-1);
  /** When the player last showed a new frame, and whether the timeline it was handed is loaded. */
  const tick = useRef({ at: 0, ms: -1 });
  const ready = useRef(false);
  /** One commit with the player told to pause, so the next tells it to play again. */
  const [kick, setKick] = useState(false);
  useEffect(() => {
    ready.current = false;
  }, [shown]);
  useEffect(() => {
    if (!kick) return;
    const id = requestAnimationFrame(() => setKick(false));
    return () => cancelAnimationFrame(id);
  }, [kick]);
  // The button never says playing over a video that stands still: a player that stopped by itself is started
  // again, moved a little past the spot if it will not go, and if nothing works the button shows paused.
  useEffect(() => {
    if (!playing || !hasVideo) return;
    tick.current.at = Date.now();
    let misses = 0;
    const id = setInterval(() => {
      if (!ready.current) {
        tick.current.at = Date.now();
        return;
      }
      if (Date.now() - tick.current.at < STALL_MS) {
        misses = 0;
        return;
      }
      const store = useStudioStore.getState();
      if (store.playheadMs >= totalMs - END_SLACK_MS || misses >= STALL_TRIES) {
        if (misses < STALL_TRIES) {
          lastEmitted.current = totalMs;
          store.setPlayhead(totalMs);
        }
        store.setPlaying(false);
        return;
      }
      misses += 1;
      tick.current.at = Date.now();
      if (misses > 1) void viewRef.current?.seekTo(Math.min(totalMs, store.playheadMs + 40 * (misses - 1)), true).catch(() => undefined);
      setKick(true);
    }, STALL_CHECK_MS);
    return () => clearInterval(id);
  }, [playing, hasVideo, totalMs]);
  const warned = useRef(false);
  const preciseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!hasVideo) return;
    const unsubscribe = useStudioStore.subscribe((state, prev) => {
      const ms = state.playheadMs;
      // Play pressed with the exact seek still waiting: it goes now, before the player starts, never into a
      // video that is already running (that pulled the picture back a moment after Play).
      if (state.playing && !prev.playing && preciseTimer.current) {
        clearTimeout(preciseTimer.current);
        preciseTimer.current = null;
        void viewRef.current?.seekTo(ms, true).catch(() => undefined);
        return;
      }
      if (ms === prev.playheadMs || ms === lastEmitted.current) return;
      void viewRef.current?.seekTo(ms, false).catch(() => undefined);
      if (preciseTimer.current) clearTimeout(preciseTimer.current);
      preciseTimer.current = setTimeout(() => {
        preciseTimer.current = null;
        void viewRef.current?.seekTo(ms, true).catch(() => undefined);
      }, PRECISE_SEEK_DELAY_MS);
    });
    return () => {
      unsubscribe();
      if (preciseTimer.current) clearTimeout(preciseTimer.current);
    };
  }, [hasVideo]);

  if (!VideoEditorPreview || !hasVideo) return null;

  const onTime = (e: PreviewTimeEvent) => {
    const ms = Math.max(0, Math.round(e.nativeEvent.positionMs));
    if (ms !== tick.current.ms) tick.current = { at: Date.now(), ms };
    lastEmitted.current = ms;
    setPlayhead(ms);
  };
  const onError = (_e: PreviewErrorEvent) => {
    // One notice per editor visit; the timeline keeps working without the preview.
    if (warned.current) return;
    warned.current = true;
    toast.error('Preview could not play this clip');
  };

  return (
    <VideoEditorPreview
      ref={viewRef}
      timeline={shown}
      playing={playing && !kick}
      rate={rate}
      onTime={onTime}
      onReady={() => {
        ready.current = true;
        tick.current.at = Date.now();
      }}
      onEnd={() => {
        // Park on the last frame's time so the clock reads the full length and Play starts over.
        lastEmitted.current = totalMs;
        setPlayhead(totalMs);
        setPlaying(false);
      }}
      onError={onError}
      style={StyleSheet.absoluteFill}
    />
  );
}
