// Resolves a picture asset to something <Image> can show. A file on this
// phone wins, its own or the copy kept of its upload; otherwise it is signed
// from whichever bucket holds it (lib/clip-cache). The aspect is the file's
// own once it has been measured, because that is what the render uses.
import { useEffect, useMemo, useState } from 'react';
import { Image } from 'react-native';

import type { MediaAsset } from '../../../../lib/edit-document';
import { localMedia, signMedia } from '../../../../lib/clip-cache';

export type OverlayImageSource = { uri: string | null; aspect: number; /** The aspect is the file's, not a guess. */ known: boolean };

export function useOverlayImage(asset: MediaAsset | null): OverlayImageSource {
  // A draft reopened after an app update or a cache purge still names a file that is gone.
  const rawLocal = asset?.localUri ?? null;
  const storagePath = asset?.storagePath ?? null;
  const localUri = useMemo(() => localMedia({ localUri: rawLocal, storagePath }), [rawLocal, storagePath]);
  const knownAspect =
    asset && asset.width && asset.height && asset.width > 0 && asset.height > 0
      ? asset.width / asset.height
      : null;
  const [signed, setSigned] = useState<{ path: string; url: string } | null>(null);
  const [measured, setMeasured] = useState<number | null>(null);
  const uri = localUri ?? (storagePath && signed?.path === storagePath ? signed.url : null);

  useEffect(() => {
    if (localUri || !storagePath) return;
    let cancelled = false;
    signMedia(storagePath)
      .then((url) => {
        if (!cancelled) setSigned({ path: storagePath, url });
      })
      // The picture shows once it can be signed; the overlay stays in place meanwhile.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [localUri, storagePath]);

  useEffect(() => {
    if (!uri || asset?.kind === 'video') return;
    let cancelled = false;
    Image.getSize(
      uri,
      (w, h) => {
        if (!cancelled && w > 0 && h > 0) setMeasured(w / h);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [uri, asset?.kind]);

  return { uri, aspect: measured ?? knownAspect ?? 1, known: (measured ?? knownAspect) !== null };
}
