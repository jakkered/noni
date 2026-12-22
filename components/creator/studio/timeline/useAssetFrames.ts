// Poster frames for one video asset at k * frameIntervalMs, loaded once per
// uri and shared by every cell cut from it. iOS batches through the native
// module; elsewhere expo-video-thumbnails is one call per frame, so the
// fallback keeps the count small.
import * as VideoThumbnails from 'expo-video-thumbnails';
import { useEffect, useMemo, useState } from 'react';

import { localMedia, useClipCache } from '../../../../lib/clip-cache';
import type { MediaAsset } from '../../../../lib/edit-document';
import { isVideoEditorAvailable, thumbnails } from '../../../../modules/video-editor';

export type AssetFrames = { frames: string[]; frameIntervalMs: number };

/** 2x the 56px track height so thumbnails stay crisp on retina. */
export const FRAME_HEIGHT = 112;
const BASE_INTERVAL_MS = 1000;
const MAX_NATIVE_FRAMES = 60;
const MAX_FALLBACK_FRAMES = 16;

const cache = new Map<string, Promise<string[]>>();

export function frameIntervalFor(durationMs: number): number {
  const maxFrames = isVideoEditorAvailable() ? MAX_NATIVE_FRAMES : MAX_FALLBACK_FRAMES;
  const steps = Math.max(1, Math.ceil(durationMs / (BASE_INTERVAL_MS * maxFrames)));
  return steps * BASE_INTERVAL_MS;
}

async function loadFallback(uri: string, timesMs: number[]): Promise<string[]> {
  const out: string[] = [];
  let last = '';
  for (const time of timesMs) {
    try {
      const result = await VideoThumbnails.getThumbnailAsync(uri, { time, quality: 0.5 });
      last = result.uri;
    } catch {
      // keep the previous frame for this slot
    }
    out.push(last);
  }
  return out;
}

function loadFrames(uri: string, durationMs: number): Promise<string[]> {
  const existing = cache.get(uri);
  if (existing) return existing;
  const interval = frameIntervalFor(durationMs);
  const count = Math.max(1, Math.ceil(durationMs / interval));
  const times = Array.from({ length: count }, (_, k) => k * interval);
  const promise = (isVideoEditorAvailable() ? thumbnails(uri, times, FRAME_HEIGHT) : loadFallback(uri, times))
    .catch((): string[] => [])
    .then((frames) => {
      // A take read right after Stop can still be flushing: a load that got nothing is not kept, so the next ask tries again.
      if (!frames.some((f) => f.length > 0)) cache.delete(uri);
      return frames;
    });
  cache.set(uri, promise);
  return promise;
}

const RETRY_MS = [1200, 3000, 6000];

export function useAssetFrames(asset: MediaAsset | null): AssetFrames {
  // The file as it is on this phone now: iOS moves the app's folder on an update.
  const stored = asset?.kind === 'video' ? asset.localUri : null;
  const path = asset?.kind === 'video' ? asset.storagePath : null;
  // A clip still on its way gets its frames when its file lands.
  const landed = useClipCache((s) => (path ? s.here[path] : undefined));
  const uri = useMemo(() => localMedia({ localUri: stored, storagePath: path }) ?? landed ?? '', [stored, path, landed]);
  const durationMs = asset?.durationMs ?? 0;
  const frameIntervalMs = frameIntervalFor(durationMs);
  const [loaded, setLoaded] = useState<{ uri: string; frames: string[] }>({ uri: '', frames: [] });

  useEffect(() => {
    if (uri.length === 0 || durationMs <= 0) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = (attempt: number) => {
      void loadFrames(uri, durationMs).then((frames) => {
        if (!alive) return;
        if (frames.some((f) => f.length > 0)) setLoaded({ uri, frames });
        else if (attempt < RETRY_MS.length) timer = setTimeout(() => load(attempt + 1), RETRY_MS[attempt]);
      });
    };
    load(0);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [uri, durationMs]);

  return { frames: loaded.uri === uri ? loaded.frames : [], frameIntervalMs };
}
