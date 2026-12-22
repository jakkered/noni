import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { Directory, File, Paths } from 'expo-file-system';

import type { MediaAsset } from '../../../../lib/edit-document';
import { MAX_CLIP_MS, MIN_TAKE_MS, RECORD_ARM_MS, STOP_WATCHDOG_MS } from './constants';
import { videoAsset } from './media-assets';
import { dialog } from '../../../v2/Dialog';

export type RecorderPhase = 'idle' | 'starting' | 'recording';

export type Recorder = {
  phase: RecorderPhase;
  /** True from the tap that starts a take to the tap that stops it: what the screen shows, ahead of the camera. */
  live: boolean;
  /** Wall-clock start of the live take, null unless recording. */
  startedAt: number | null;
  /** Takes stopped and still being written or read; each lands through onAsset, in the order filmed. */
  pending: number;
  /** Lengths in ms of takes that are over on screen and not yet handed to onAsset, in the order filmed. */
  flyingMs: number[];
  /** `retries`: a take the camera refuses at once is tried again this many times, for a start right after a flip. */
  start(retries?: number): void;
  stop(): void;
};

/** What a take needs from a camera: expo-camera's view, or the app's own recording camera behind the same two calls. */
export type TakeCam = {
  recordAsync(options?: { codec?: 'avc1'; maxDuration?: number }): Promise<{ uri: string } | undefined>;
  stopRecording(): void;
};

type Params = {
  cameraRef: RefObject<TakeCam | null>;
  cameraReadyAt: number | null;
  onAsset(asset: MediaAsset): void;
};

/**
 * Camera takes land in the cache directory, which the OS may purge before
 * the upload. Move each take into the documents directory; if that fails the
 * cache file is used as it is.
 */
async function keepTake(uri: string): Promise<string> {
  try {
    const dir = new Directory(Paths.document, 'noni-takes');
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = new File(uri);
    await file.move(dir);
    return file.uri;
  } catch {
    // The cache copy still works for this session; the upload reads it soon.
    return uri;
  }
}

/** A take that fails this soon after it began never started; one that ran longer is a real failure. */
const RETRY_WITHIN_MS = 1_500;
const RETRY_WAIT_MS = 300;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The screen never waits on the camera. A tap on stop ends the take on screen
 * at once; the file is finished and read behind it. A tap on record while the
 * last file is still closing is held and starts the moment the camera is free.
 */
export function useRecorder({ cameraRef, cameraReadyAt, onAsset }: Params): Recorder {
  const [phase, setPhaseState] = useState<RecorderPhase>('idle');
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [queued, setQueued] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [pending, setPending] = useState(0);
  const [flying, setFlying] = useState<{ id: number; ms: number }[]>([]);
  const phaseRef = useRef<RecorderPhase>('idle');
  const sessionRef = useRef(0);
  const cancelRef = useRef(false);
  const queuedRef = useRef(false);
  /** The stop tap has been taken for the take the camera is still writing. */
  const stoppingRef = useRef(false);
  /** True while the camera holds a take open, from recordAsync to its result. */
  const nativeRef = useRef(false);
  const recordStartAtRef = useRef(0);
  const stopAtRef = useRef(0);
  const stopDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onAssetRef = useRef(onAsset);
  /** Takes are read one after another, so they land in the order they were filmed. */
  const tailRef = useRef<Promise<void>>(Promise.resolve());
  const startRef = useRef<() => void>(() => undefined);
  /** False once the screen is gone: state is left alone, but a take still on its way is kept. */
  const mountedRef = useRef(true);
  /** The session the stop watchdog gave up on; its take is still kept if it turns up. */
  const stalledRef = useRef(0);

  useEffect(() => {
    onAssetRef.current = onAsset;
  }, [onAsset]);

  const setPhase = useCallback((next: RecorderPhase) => {
    phaseRef.current = next;
    if (mountedRef.current) setPhaseState(next);
  }, []);
  const setStop = useCallback((on: boolean) => {
    stoppingRef.current = on;
    if (mountedRef.current) setStopping(on);
  }, []);
  const setQueue = useCallback((on: boolean) => {
    queuedRef.current = on;
    if (mountedRef.current) setQueued(on);
  }, []);

  /** A take is over on screen: its length counts toward the post until the clip itself lands. */
  const fly = useCallback((id: number, ms: number) => {
    if (mountedRef.current) setFlying((f) => (f.some((x) => x.id === id) ? f : [...f, { id, ms }]));
  }, []);
  const land = useCallback((id: number) => {
    if (mountedRef.current) setFlying((f) => (f.some((x) => x.id === id) ? f.filter((x) => x.id !== id) : f));
  }, []);

  const clearTimers = useCallback(() => {
    if (stopDelayRef.current) clearTimeout(stopDelayRef.current);
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    stopDelayRef.current = null;
    watchdogRef.current = null;
  }, []);

  // Leaving mid take: stop the camera while it is still mounted so the file
  // is finished, and let the result through. A take is never dropped because
  // the screen closed.
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Read at cleanup on purpose: it is the camera that is mounted right now, about to go.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      if (nativeRef.current) cameraRef.current?.stopRecording();
    };
  }, [cameraRef]);
  useEffect(() => () => clearTimers(), [clearTimers]);

  /** The camera is free again: back to idle, and a held record tap starts now. */
  const release = useCallback(() => {
    clearTimers();
    setStop(false);
    if (mountedRef.current) setStartedAt(null);
    setPhase('idle');
    if (queuedRef.current) {
      setQueue(false);
      if (mountedRef.current) startRef.current();
    }
  }, [clearTimers, setPhase, setStop, setQueue]);

  const start = useCallback((retries = 0) => {
    const cam = cameraRef.current;
    if (!cam || cameraReadyAt === null) return;
    // The last take's file is still closing: hold this tap until the camera is free.
    if (phaseRef.current === 'recording' && stoppingRef.current) {
      setQueue(true);
      return;
    }
    if (phaseRef.current !== 'idle') return;
    const session = ++sessionRef.current;
    cancelRef.current = false;
    setPhase('starting');

    void (async () => {
      const armWait = Math.max(0, cameraReadyAt + RECORD_ARM_MS - Date.now());
      if (armWait > 0) await sleep(armWait);
      if (sessionRef.current !== session) return;
      if (cancelRef.current) {
        setPhase('idle');
        return;
      }
      if (!mountedRef.current) return;
      let begunAt = Date.now();
      let uri: string | null = null;
      let failed: unknown = null;
      for (let tries = 0; ; tries++) {
        begunAt = Date.now();
        recordStartAtRef.current = begunAt;
        setStartedAt(begunAt);
        setPhase('recording');
        failed = null;
        nativeRef.current = true;
        try {
          uri = (await cam.recordAsync({ codec: 'avc1', maxDuration: MAX_CLIP_MS / 1000 }))?.uri ?? null;
        } catch (e) {
          failed = e ?? new Error('Try again.');
        }
        // A camera still settling after a flip refuses at once: give it a moment and go again, with nothing shown.
        const again = () => !!failed && tries < retries && Date.now() - begunAt < RETRY_WITHIN_MS && sessionRef.current === session && !stoppingRef.current && mountedRef.current;
        if (!again()) break;
        await sleep(RETRY_WAIT_MS);
        if (!again()) break;
      }
      // A result for a session that was replaced is only kept when the watchdog gave up on it too early.
      const current = sessionRef.current === session;
      const late = stalledRef.current === session;
      if (current || late) nativeRef.current = false;
      if (!current && !late) return;
      // The camera hit its own limit with no stop tap: the take ends now.
      const tookMs = Math.max(MIN_TAKE_MS, (current && stoppingRef.current ? stopAtRef.current : Date.now()) - begunAt);
      if (!failed && uri) fly(session, tookMs);
      else land(session);
      if (current) release();
      if (failed) {
        const why = failed instanceof Error ? failed.message : 'Try again.';
        // A whole take with no picture: iOS pauses a camera that uses the mic while the phone is on a call.
        const paused = tookMs > RETRY_WITHIN_MS && why.includes('Nothing was recorded');
        if (current && mountedRef.current) dialog.alert(paused ? 'Camera paused' : 'Recording failed', paused ? 'Calls pause the camera. Hang up, then record again.' : why);
        return;
      }
      if (!uri) {
        if (current && mountedRef.current) dialog.alert('Clip not saved', 'Record it again.');
        return;
      }
      const taken = uri;
      if (mountedRef.current) setPending((n) => n + 1);
      tailRef.current = tailRef.current
        .then(async () => {
          const asset = await videoAsset(await keepTake(taken), tookMs);
          onAssetRef.current(asset);
          land(session);
        })
        .catch(() => {
          land(session);
          if (mountedRef.current) dialog.alert('Clip not saved', 'Record it again.');
        })
        .finally(() => {
          if (mountedRef.current) setPending((n) => Math.max(0, n - 1));
        });
    })();
  }, [cameraRef, cameraReadyAt, setPhase, setQueue, release, fly, land]);
  useEffect(() => {
    startRef.current = start;
  }, [start]);

  const stop = useCallback(() => {
    if (queuedRef.current) {
      // The held take never began.
      setQueue(false);
      return;
    }
    const current = phaseRef.current;
    if (current === 'starting') {
      cancelRef.current = true;
      return;
    }
    if (current !== 'recording' || stoppingRef.current) return;
    const session = sessionRef.current;
    stopAtRef.current = Date.now();
    // The take is over on screen now; the camera closes the file behind it.
    setStop(true);
    setStartedAt(null);
    // A stop right after start hands AVFoundation nothing to write.
    const stopIn = Math.max(0, MIN_TAKE_MS - (Date.now() - recordStartAtRef.current));
    if (stopIn > 0) stopAtRef.current += stopIn;
    fly(session, stopAtRef.current - recordStartAtRef.current);
    stopDelayRef.current = setTimeout(() => {
      stopDelayRef.current = null;
      cameraRef.current?.stopRecording();
    }, stopIn);
    watchdogRef.current = setTimeout(() => {
      if (sessionRef.current !== session || phaseRef.current !== 'recording') return;
      stalledRef.current = session;
      sessionRef.current += 1;
      land(session);
      setQueue(false);
      release();
      dialog.alert('Camera stalled', 'Record it again.');
    }, STOP_WATCHDOG_MS + stopIn);
  }, [cameraRef, release, setStop, setQueue, fly, land]);

  const live = queued || phase === 'starting' || (phase === 'recording' && !stopping);
  const flyingMs = useMemo(() => flying.map((x) => x.ms), [flying]);
  return { phase, live, startedAt, pending, flyingMs, start, stop };
}
