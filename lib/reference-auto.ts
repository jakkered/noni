/**
 * A company's reference videos are each made into a guided post without anyone
 * asking (owner 2026-12-09), so creators get Use format on them.
 *
 * For every reference link with no post in the library yet: a quiet run is
 * started on the server (reference-post, `auto`: no push), and when it is
 * ready the post is saved the same way a reviewed one is. What the manager
 * said to change when adding the link goes with the run. A link whose run
 * failed is tried again, three times in all and minutes apart; after that, or
 * once its post was made (even if the manager deleted it), it is left alone.
 */
import { useCallback, useRef } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';

import { writeBriefCaption } from './brief-caption';
import { importSaveInput } from './brief-import';
import { uid } from './brief-library';
import { useLibStore } from './brief-library-api';
import { REFERENCE_VIDEOS, isFormatLink, sameVideo, videoKey } from './inspiration';
import { loadMyListings, pickListing } from './marketplace-api';
import { dismissPost, followPost, linkPosts, startPost } from './reference-brief';

const STARTED = (companyId: string) => `noni.reference-auto.${companyId}`;
const NOTES = (companyId: string) => `noni.reference-notes.${companyId}`;
const LOOK_MS = 8000;
const TRIES = 3;
const RETRY_MS = 5 * 60_000;
const DOWN_RETRY_MS = 10 * 60_000;
let busy = false;

/** How often each link was started, and when last. */
type Started = Record<string, { n: number; at: number }>;

async function startedFor(companyId: string): Promise<Started> {
  try {
    const raw = await AsyncStorage.getItem(STARTED(companyId));
    const saved: unknown = raw ? JSON.parse(raw) : {};
    // The first version kept a plain list of links.
    if (Array.isArray(saved)) return Object.fromEntries(saved.filter((x): x is string => typeof x === 'string').map((k) => [k, { n: 1, at: 0 }]));
    return saved && typeof saved === 'object' ? (saved as Started) : {};
  } catch {
    return {};
  }
}

/** Only links saved before the server started keeping campaign notes need this fallback. */
async function notesFor(companyId: string): Promise<Record<string, string>> {
  try {
    const raw = await AsyncStorage.getItem(NOTES(companyId));
    const saved: unknown = raw ? JSON.parse(raw) : {};
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** One pass. True while a post is still being made, so the caller looks again. */
export async function syncReferencePosts(companyId: string, userId: string | null): Promise<boolean> {
  if (busy) return true;
  busy = true;
  try {
    const links = (pickListing(await loadMyListings(companyId))?.post_formats ?? []).filter(isFormatLink).slice(0, REFERENCE_VIDEOS);
    if (!links.length) return false;
    const lib = useLibStore.getState();
    if (!(lib.loaded && lib.companyId === companyId)) await lib.load(companyId);
    const have = useLibStore.getState().briefs;
    const need = links.filter((l) => !have.some((b) => sameVideo(b.link, l)));
    if (!need.length) return false;

    const runs = await linkPosts();
    const started = await startedFor(companyId);
    const notes = await notesFor(companyId);
    let pending = false;
    // `free`: the last try never got as far as the video (the scraper was down), so it does not count as one.
    const begin = async (link: string, free = false) => {
      const key = videoKey(link);
      await startPost(link, notes[key] ?? '', true);
      started[key] = { n: Math.max(1, (started[key]?.n ?? 0) + (free ? 0 : 1)), at: Date.now() };
      await AsyncStorage.setItem(STARTED(companyId), JSON.stringify(started)).catch(() => undefined);
      pending = true;
    };
    for (const link of need) {
      const run = runs.find((r) => r.auto && sameVideo(r.url, link));
      if (run?.status === 'ready') {
        try {
          const post = await followPost(run.id);
          const input = importSaveInput({ ...post, link }, uid());
          const out = useLibStore.getState().saveBrief(input, { userId, name: 'You' });
          const error = await out.synced;
          if (!error && !/\S/.test(input.caption ?? '')) void writeBriefCaption(input.id);
          await dismissPost(run.id);
        } catch {
          // Left as it is; the next pass tries again.
        }
      } else if (run && run.status !== 'failed') {
        pending = true;
      } else {
        const tried = started[videoKey(link)];
        // Never started, or its run failed and it has tries left. A link whose run is gone was made before: left alone.
        // The scraper being down costs nothing and says nothing about the video: it is tried again for as long as it takes.
        // A quota failure is retried by the server sweep. Keep the note on its row.
        if (run?.error === 'Monthly video reading limit reached.') continue;
        const down = !!run && /could not be read just now/i.test(run.error ?? '');
        const again = run ? (down || (tried?.n ?? 1) < TRIES) && Date.now() - (tried?.at ?? 0) > (down ? DOWN_RETRY_MS : RETRY_MS) : !tried;
        if (!again) continue;
        try {
          await begin(link, down);
          if (run) await dismissPost(run.id);
        } catch {
          // Not a manager here, or the post could not be opened: nothing to wait on.
        }
      }
    }
    return pending;
  } catch {
    return false;
  } finally {
    busy = false;
  }
}

/** Keeps the reference posts made while this screen is in view. `tick` changes when a link was just added. */
export function useReferencePosts(companyId: string | null | undefined, userId: string | null, tick = 0): void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!companyId) return;
      let live = true;
      const look = async () => {
        const pending = await syncReferencePosts(companyId, userId);
        if (live && pending) timer.current = setTimeout(() => void look(), LOOK_MS);
      };
      void look();
      return () => {
        live = false;
        if (timer.current) clearTimeout(timer.current);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [companyId, userId, tick]),
  );
}
