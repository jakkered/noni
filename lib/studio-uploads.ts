// Background upload of studio assets. Any asset in the document with a
// local file and no storage path is uploaded to the videos bucket and its
// storagePath written back without touching undo history. What is in flight
// and what already landed live at module scope, keyed by assignment and
// asset id (one asset id, such as a feature screenshot, can appear in several
// assignments), so undo,
// redo and the record to edit hop (two hook instances) never upload twice.
import { File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { referencedAssetIds, updateAsset, type EditDocument, type MediaAsset } from './edit-document';
import { fileSize, tooLargeToStore, uploadFileToStorage, waitForStableFile } from './storage-upload';
import { useStudioStore } from './studio-store';

export function studioAssetPath(companyId: string, assignmentId: string, asset: MediaAsset): string {
  return `${companyId}/${assignmentId}/asset-${asset.id}.${asset.kind === 'video' ? 'mp4' : 'jpg'}`;
}

/** Images are re-encoded to JPEG so camera roll HEIC never reaches the bucket. */
async function prepareUpload(asset: MediaAsset, localUri: string): Promise<{ uri: string; contentType: string }> {
  if (asset.kind === 'video') return { uri: localUri, contentType: 'video/mp4' };
  const result = await ImageManipulator.manipulateAsync(localUri, [], {
    compress: 0.9,
    format: ImageManipulator.SaveFormat.JPEG,
  });
  return { uri: result.uri, contentType: 'image/jpeg' };
}

function withPath(doc: EditDocument, assetId: string, storagePath: string): EditDocument {
  if (!doc.assets.some((a) => a.id === assetId && a.storagePath !== storagePath)) return doc;
  return doc.format === 'video'
    ? updateAsset(doc, assetId, { storagePath })
    : updateAsset(doc, assetId, { storagePath });
}

/**
 * Write a landed upload's path into the assignment's document: the live one,
 * the one a drag started from and every undo step, so neither undo nor a
 * cancelled gesture brings back a copy that looks not uploaded. A document
 * another assignment loaded meanwhile is left alone.
 */
function writePath(assignmentId: string, assetId: string, storagePath: string): void {
  useStudioStore.setState((s) => {
    if (!s.document || (s.ownerId !== null && s.ownerId !== assignmentId)) return s;
    const patch = (d: EditDocument) => withPath(d, assetId, storagePath);
    const patchAll = (list: EditDocument[]) => {
      const next = list.map(patch);
      return next.some((d, i) => d !== list[i]) ? next : list;
    };
    const document = patch(s.document);
    const gestureBase = s.gestureBase ? patch(s.gestureBase) : null;
    const past = patchAll(s.past);
    const future = patchAll(s.future);
    if (document === s.document && gestureBase === s.gestureBase && past === s.past && future === s.future) return s;
    return { document, gestureBase, past, future, dirty: s.dirty || document !== s.document };
  });
}

/** Storage answers a second upload to a taken path this way: the first one landed and only its reply was lost. */
function alreadyStored(e: unknown): boolean {
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  return /already exists|duplicate|409/i.test(message);
}

/** An upload that has not answered in this long is given up on so it can be tried again. */
const UPLOAD_STALL_MS = 10 * 60_000;

function withStallGuard<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The upload stalled')), UPLOAD_STALL_MS);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error('The upload failed'));
      },
    );
  });
}

export type StudioUploadState = {
  pending: number;
  failed: number;
  /** Assets with no storage path whose local file is gone; they can never upload. */
  missing: string[];
  retry(): void;
};

const inFlight = new Set<string>();
/** Files storage refused as too big, by key, with the size refused: the same bytes are not sent again for a while. */
const refused = new Map<string, { size: number; at: number }>();
const REFUSED_HOLD_MS = 5 * 60_000;

function sizeOf(uri: string): number {
  try {
    return fileSize(uri) ?? 0;
  } catch {
    return 0;
  }
}

const landed = new Map<string, string>();
const keyOf = (assignmentId: string, assetId: string) => `${assignmentId}:${assetId}`;
const cameraUploads = new Map<string, Promise<string | null>>();

/** Next can open the editor while the camera is still uploading the same file. Share the path as soon as it lands. */
export function trackCameraUpload(assignmentId: string, assetId: string, path: string, upload: Promise<void>): Promise<string | null> {
  const key = keyOf(assignmentId, assetId);
  const run = withStallGuard(upload).then(() => {
    landed.set(key, path);
    return path;
  }, () => null).finally(() => cameraUploads.delete(key));
  cameraUploads.set(key, run);
  return run;
}

export function cameraUploadPath(assignmentId: string, assetId: string): Promise<string | null> {
  const key = keyOf(assignmentId, assetId);
  return cameraUploads.get(key) ?? Promise.resolve(landed.get(key) ?? null);
}

function fileExists(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

const KEPT_DIR = /\/(noni-takes|noni-features)\/([^/]+)$/;

/**
 * The readable local file for a stored localUri, or null when it is gone.
 * Files kept in the documents directory are found again after the app's
 * container path changes (iOS app updates move it). Non file URIs are
 * trusted as they are.
 */
export function resolveLocalUri(uri: string | null): string | null {
  if (!uri) return null;
  if (!uri.startsWith('file:')) return uri;
  if (fileExists(uri)) return uri;
  const kept = KEPT_DIR.exec(uri);
  if (!kept) return null;
  try {
    const moved = new File(Paths.document, kept[1], kept[2]);
    return moved.exists ? moved.uri : null;
  } catch {
    return null;
  }
}

function localFileExists(uri: string): boolean {
  return resolveLocalUri(uri) !== null;
}

/** Ids of assets that are not uploaded and have no readable local file. */
export function missingAssetIds(
  assets: readonly MediaAsset[],
  assignmentId: string,
  exists: (uri: string) => boolean = localFileExists,
  /** Only these assets count; one nothing on the timeline uses cannot hold a post back. */
  referenced: ReadonlySet<string> | null = null,
): string[] {
  return assets
    .filter((a) => {
      if (referenced && !referenced.has(a.id)) return false;
      const key = keyOf(assignmentId, a.id);
      return !a.storagePath && !landed.has(key) && !inFlight.has(key) && !cameraUploads.has(key) && (!a.localUri || !exists(a.localUri));
    })
    .map((a) => a.id);
}

/** How many assets still have to upload, and how many of those gave up. Assets nothing uses are not counted. */
export function uploadCounts(
  assets: readonly MediaAsset[],
  referenced: ReadonlySet<string>,
  missing: readonly string[],
  failed: ReadonlySet<string>,
): { pending: number; failed: number } {
  let pending = 0;
  let stopped = 0;
  for (const a of assets) {
    if (a.storagePath || !a.localUri || !referenced.has(a.id) || missing.includes(a.id)) continue;
    if (failed.has(a.id)) stopped += 1;
    else pending += 1;
  }
  return { pending, failed: stopped };
}

export function useStudioUploads(params: { companyId: string; assignmentId: string } | null): StudioUploadState {
  const document = useStudioStore((s) => s.document);
  /** Uploads that gave up. A new set each change, so the counts and the upload pass run again. */
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    if (!params || !document) return;
    const { companyId, assignmentId } = params;
    const { ownerId } = useStudioStore.getState();
    if (ownerId !== null && ownerId !== assignmentId) return;

    for (const asset of document.assets) {
      if (asset.storagePath) continue;
      const key = keyOf(assignmentId, asset.id);
      const known = landed.get(key);
      if (known) {
        writePath(assignmentId, asset.id, known);
        continue;
      }
      if (!asset.localUri || inFlight.has(key) || failed.has(asset.id)) continue;
      const localUri = resolveLocalUri(asset.localUri);
      if (!localUri) continue;

      inFlight.add(key);
      const path = studioAssetPath(companyId, assignmentId, asset);
      void (async () => {
        try {
          const camera = cameraUploads.get(key);
          if (camera) {
            const uploaded = await camera;
            if (uploaded) {
              writePath(assignmentId, asset.id, uploaded);
              return;
            }
          }
          await withStallGuard(
            (async () => {
              await waitForStableFile(localUri);
              const before = refused.get(key);
              if (before && before.size === sizeOf(localUri) && Date.now() - before.at < REFUSED_HOLD_MS) {
                throw new Error('The object exceeded the maximum allowed size');
              }
              const prepared = await prepareUpload(asset, localUri);
              await uploadFileToStorage({ bucket: 'videos', path, localUri: prepared.uri, contentType: prepared.contentType });
            })(),
          );
          landed.set(key, path);
          writePath(assignmentId, asset.id, path);
        } catch (e) {
          if (alreadyStored(e)) {
            landed.set(key, path);
            writePath(assignmentId, asset.id, path);
          } else {
            console.warn('studio asset upload failed', asset.id, e);
            const size = sizeOf(localUri);
            const held = refused.get(key);
            const again = !!held && Date.now() - held.at < REFUSED_HOLD_MS;
            if (tooLargeToStore(e) && !again) refused.set(key, { size, at: Date.now() });
            // Kept where it can be read later: the phone's console is gone by the time anyone asks.
            if (!again) {
              const report = new Error(`Studio upload failed (${asset.kind}, ${Math.round(size / 1e6)} MB): ${e instanceof Error ? e.message : String(e)}`);
              // Loaded here, not at the top: the log pulls in native modules the upload counts do not need.
              void import('./error-log').then((m) => m.logClientError(report, { route: 'studio-upload' })).catch(() => {});
            }
            setFailed((prev) => new Set(prev).add(asset.id));
          }
        } finally {
          inFlight.delete(key);
        }
      })();
    }
  }, [params, document, failed]);

  // File checks are synchronous; run them only when the asset list changes,
  // not on every document edit or gesture frame.
  const assets = document?.assets;
  const assetKey = assets ? assets.map((a) => `${a.id}|${a.localUri ?? ''}|${a.storagePath ?? ''}`).join('\n') : '';
  const assignmentKey = params?.assignmentId ?? '';
  const referencedKey = document ? [...referencedAssetIds(document)].sort().join('|') : '';
  const referenced = useMemo(
    () => new Set(referencedKey ? referencedKey.split('|') : []),
    [referencedKey],
  );
  const missing = useMemo(
    () => (assets && assignmentKey ? missingAssetIds(assets, assignmentKey, undefined, referenced) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assetKey, assignmentKey, referenced],
  );
  const counts = useMemo(
    () => uploadCounts(assets ?? [], referenced, missing, failed),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assetKey, referenced, missing, failed],
  );
  const retry = useCallback(() => setFailed(new Set()), []);
  return { pending: counts.pending, failed: counts.failed, missing, retry };
}
