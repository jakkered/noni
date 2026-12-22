// The camera starts listening as each upload finishes. The editor joins the same request,
// including when the creator taps Next immediately or reopens the same take.
import { useEffect, useMemo, useState } from 'react';

import { rememberWords, runAutoEdit, unheardTakes, type Word } from './auto-edit';
import type { MediaAsset, VideoDocument } from './edit-document';
import { onVideo, useStudioStore } from './studio-store';

export type CaptionStatus = 'off' | 'getting' | 'failed' | 'complete';
export type CaptionTools = { status: CaptionStatus; retry(): void };

const AT_ONCE = 3;
const MAX_CACHED = 64;
const runs = new Map<string, Promise<Word[] | null>>();
const heard = new Map<string, Word[]>();

/** Silence is an empty transcript. A failed request is never cached as silence. */
export function takeWords(assignmentId: string, take: MediaAsset): Promise<Word[] | null> {
  if (!take.storagePath) return Promise.resolve(null);
  const key = JSON.stringify([assignmentId, take.id, take.storagePath]);
  const cached = heard.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = runs.get(key);
  if (pending) return pending;
  const request = async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await runAutoEdit({ assignmentId, takes: [take], features: [], mode: 'words' }).catch(() => null);
      const words = reply?.takes.find((t) => t.asset_id === take.id)?.words;
      if (!Array.isArray(words)) continue;
      if (heard.size >= MAX_CACHED) heard.delete(heard.keys().next().value!);
      heard.set(key, words);
      return words;
    }
    return null;
  };
  const run = request().finally(() => runs.delete(key));
  runs.set(key, run);
  return run;
}

export function useTakeCaptions(assignmentId: string | null, doc: VideoDocument | null, uploads?: { failed: number; retry(): void }, owner = assignmentId): CaptionTools {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  const dragging = useStudioStore((s) => !!s.gestureBase);
  const { assets, blocks, autoEdit, subtitles } = doc ?? {};
  const enabled = !!subtitles?.enabled;
  const waiting = useMemo(
    () => enabled && assets && blocks ? unheardTakes({ assets, blocks, autoEdit }) : [],
    [enabled, assets, blocks, autoEdit],
  );

  useEffect(() => {
    // A gesture owns its document. Any replies that arrive during it are already cached for release.
    if (!assignmentId || !owner || dragging || !waiting.length) return;
    let live = true;
    for (const take of waiting.filter((t) => t.storagePath && !failed.has(t.id)).slice(0, AT_ONCE)) {
      void takeWords(assignmentId, take).then((words) => {
        const store = useStudioStore.getState();
        if (!live || store.ownerId !== owner) return;
        if (words) store.amend(onVideo((d) => rememberWords(d, take.id, words)));
        else setFailed((prev) => new Set(prev).add(take.id));
      });
    }
    return () => { live = false; };
  }, [assignmentId, owner, waiting, failed, dragging]);

  const blocked = waiting.some((t) => failed.has(t.id) || (!t.storagePath && !!uploads?.failed));
  return {
    status: !enabled ? 'off' : blocked ? 'failed' : waiting.length ? 'getting' : 'complete',
    retry() {
      setFailed(new Set());
      if (uploads?.failed) uploads.retry();
    },
  };
}
