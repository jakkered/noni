// Stored clips and pictures, kept on this phone once they have been read. A
// post opened in review fetches its clips behind the screen, so by the time
// Edit is tapped they play from the phone; until one lands, whoever asks
// streams it from a signed link instead of waiting. Everything that plays or
// draws a stored file asks here, keyed by its storage path.
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { create } from 'zustand';

import type { MediaAsset } from './edit-document';
import { resolveLocalUri } from './studio-uploads';
import { supabase } from './supabase';

const SIGNED_TTL_S = 3600;
/** A kept link is handed out only while it has a good ten minutes left. */
const LINK_MS = (SIGNED_TTL_S - 600) * 1000;
/** Clips read at once: quick on wifi, and never a dozen files together. */
const AT_ONCE = 3;
/** Files not opened for this long go when the next post is read ahead. */
const KEEP_MS = 5 * 24 * 60 * 60 * 1000;

const LIBRARY = /^[^/]+\/(library|briefs|features)\//;

/** Buckets a path may live in, the likely one first: the name says which, and pictures added in review or on a slide break the pattern. */
export function bucketsFor(path: string): ['videos' | 'brief-assets', 'videos' | 'brief-assets'] {
  return LIBRARY.test(path) ? ['brief-assets', 'videos'] : ['videos', 'brief-assets'];
}

const links = new Map<string, { pending: Promise<string>; at: number }>();

async function sign(path: string): Promise<string> {
  let why: Error | null = null;
  for (const bucket of bucketsFor(path)) {
    const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, SIGNED_TTL_S);
    if (!error && data?.signedUrl) return data.signedUrl;
    why = why ?? error;
  }
  throw why ?? new Error('Could not open this file');
}

/** A link to a stored file, from whichever bucket holds it. Asked once and shared. */
export function signMedia(path: string): Promise<string> {
  const hit = links.get(path);
  if (hit && Date.now() - hit.at < LINK_MS) return hit.pending;
  const pending = sign(path);
  links.set(path, { pending, at: Date.now() });
  pending.catch(() => {
    if (links.get(path)?.pending === pending) links.delete(path);
  });
  return pending;
}

type ClipCache = { here: Readonly<Record<string, string>> };

/** Files on this phone by storage path. Read it through a selector to hear when one lands. */
export const useClipCache = create<ClipCache>(() => ({ here: {} }));

/** Paths already looked for on disk and not found; a download that lands takes its path out. */
const absent = new Set<string>();

const folder = () => new Directory(Paths.cache, 'clips');
const fileName = (path: string) => path.replace(/[^A-Za-z0-9._-]+/g, '_');

/** The file on this phone for a stored path, or null when it has not been read yet. */
export function clipFile(path: string | null | undefined): string | null {
  if (!path || Platform.OS === 'web') return null;
  const known = useClipCache.getState().here[path];
  if (known) return known;
  if (absent.has(path)) return null;
  try {
    const file = new File(folder(), fileName(path));
    if (file.exists && file.size > 0) {
      // Told to the store after this read: this runs while a screen draws.
      const uri = file.uri;
      queueMicrotask(() => land(path, uri));
      return uri;
    }
  } catch {
    /* Not readable: it streams. */
  }
  absent.add(path);
  return null;
}

function land(path: string, uri: string): void {
  absent.delete(path);
  const { here } = useClipCache.getState();
  if (here[path] !== uri) useClipCache.setState({ here: { ...here, [path]: uri } });
}

/** What plays an asset from this phone: its own file, or the copy kept of its upload. */
export function localMedia(asset: Pick<MediaAsset, 'localUri' | 'storagePath'>): string | null {
  return resolveLocalUri(asset.localUri) ?? clipFile(asset.storagePath);
}

const flying = new Map<string, Promise<void>>();
const queue: { path: string; done: () => void }[] = [];
let running = 0;

async function fetchClip(path: string): Promise<void> {
  const dir = folder();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  // Read under another name first, so a download cut short is never taken for the clip.
  const part = new File(dir, `${fileName(path)}.part`);
  const got = await File.downloadFileAsync(await signMedia(path), part, { idempotent: true });
  const file = new File(dir, fileName(path));
  await got.move(file, { overwrite: true });
  land(path, new File(dir, fileName(path)).uri);
}

function pump(): void {
  while (running < AT_ONCE && queue.length > 0) {
    const next = queue.shift()!;
    running += 1;
    void fetchClip(next.path)
      // It streams instead, and the next screen that wants it asks again.
      .catch(() => undefined)
      .finally(() => {
        running -= 1;
        flying.delete(next.path);
        next.done();
        pump();
      });
  }
}

let swept = false;
function sweep(): void {
  if (swept) return;
  swept = true;
  try {
    const dir = folder();
    if (!dir.exists) return;
    for (const f of dir.list()) if (f instanceof File && Date.now() - (f.modificationTime ?? Date.now()) > KEEP_MS) f.delete();
  } catch {
    /* The system clears this folder by itself when it needs the room. */
  }
}

/** Starts reading stored files onto this phone, in this order. Files already here or on their way are left alone. */
export function warmClips(paths: readonly (string | null | undefined)[]): void {
  if (Platform.OS === 'web') return;
  sweep();
  for (const path of new Set(paths)) {
    if (!path || flying.has(path) || clipFile(path)) continue;
    flying.set(path, new Promise<void>((done) => queue.push({ path, done })));
  }
  pump();
}

/** The stored files a video edit plays or shows, the clips first in playing order. */
export function editPaths(doc: { assets: readonly MediaAsset[]; blocks: readonly { cells: readonly { assetId: string }[] }[]; overlays: readonly { kind: string; assetId?: string }[] }): string[] {
  const byId = new Map(doc.assets.map((a) => [a.id, a]));
  const ids = [...doc.blocks.flatMap((b) => b.cells.map((c) => c.assetId)), ...doc.overlays.flatMap((o) => (o.kind === 'image' && o.assetId ? [o.assetId] : []))];
  return [...new Set(ids)].flatMap((id) => byId.get(id)?.storagePath ?? []);
}
