// The words behind the captions. Captions on: the preview draws them from the
// words in each take, so takes nobody has listened to yet are sent to be heard
// as soon as they are uploaded. Auto edit hears them too; this is the same
// thing without the edit. One take a request, three at a time: each take's
// captions show as soon as it is heard, one slow or failed take never holds
// the rest back, and a take that fails is asked for once more on its own.
// Where it stands is said in lib/caption-status instead of showing nothing.
import { useEffect, useRef, useState } from 'react';

import { readAutoEdit, rememberWords, runAutoEdit as hearTakes, takesOf, unheardTakes, type Word } from './auto-edit';
import { useCaptionStatus } from './caption-status';
import type { VideoDocument } from './edit-document';
import { onVideo, useStudioStore } from './studio-store';

/** Takes heard at once, and how often one take is asked for before it is said to have failed. */
const AT_ONCE = 3;
const TRIES = 2;

/** What has been heard since the app opened, by take: the same post in review and in its editor is heard once. */
const heard = new Map<string, Word[]>();

export function useHeardWords({ doc, owner, assignmentId }: { doc: VideoDocument | null; /** Who the studio store's document belongs to; words are only ever written to that one. */ owner: string | null; assignmentId: string | null }): void {
  const run = useRef<{ tries: Map<string, number>; flying: Set<string>; asked: number }>({ tries: new Map(), flying: new Set(), asked: 0 });
  const [beat, setBeat] = useState(0);
  const asked = useCaptionStatus((s) => s.asked);
  const on = !!doc?.subtitles.enabled;

  useEffect(() => {
    const r = run.current;
    const say = useCaptionStatus.getState().set;
    // Nothing of this screen's is up: another one may be saying where its captions stand.
    if (!doc || !owner || !assignmentId) return;
    if (r.asked !== asked) {
      r.asked = asked;
      r.tries.clear();
    }
    // Off and on again asks once more for takes that could not be heard.
    if (!on) {
      r.tries.clear();
      say('off');
      return;
    }
    const waiting = unheardTakes(doc);
    // Words that came back while a finger was on the timeline go in now.
    const ready = waiting.filter((t) => heard.has(t.id));
    if (ready.length > 0) {
      const store = useStudioStore.getState();
      if (store.ownerId === owner) store.amend(onVideo((d) => ready.reduce((acc, t) => rememberWords(acc, t.id, heard.get(t.id) ?? []), d)));
      return;
    }
    const todo = waiting.filter((t) => !r.flying.has(t.id) && (r.tries.get(t.id) ?? 0) < TRIES);
    for (const t of todo.slice(0, Math.max(0, AT_ONCE - r.flying.size))) {
      r.flying.add(t.id);
      r.tries.set(t.id, (r.tries.get(t.id) ?? 0) + 1);
      void hearTakes({ assignmentId, takes: [t], features: [], mode: 'words' })
        .then((reply) => {
          // A take the server could not hear comes back without its words: it is asked for again.
          const got = reply.takes.find((x) => x.asset_id === t.id);
          if (!got) return;
          heard.set(t.id, got.words);
          const store = useStudioStore.getState();
          if (store.ownerId === owner) store.amend(onVideo((d) => rememberWords(d, t.id, got.words)));
        })
        .catch(() => undefined)
        .finally(() => {
          r.flying.delete(t.id);
          setBeat((n) => n + 1);
        });
    }
    const uploading = takesOf(doc).some((t) => !t.storagePath);
    const left = waiting.filter((t) => !r.flying.has(t.id) && (r.tries.get(t.id) ?? 0) >= TRIES);
    const spoken = Object.values(readAutoEdit(doc)?.words ?? {}).some((w) => w.length > 0);
    say(r.flying.size > 0 || uploading || waiting.length > left.length ? (spoken ? 'ready' : 'getting') : left.length > 0 && !spoken ? 'failed' : spoken ? 'ready' : 'none');
  }, [doc, on, owner, assignmentId, beat, asked]);
}
