// The editor's timeline brought in line with the camera: clips filmed again,
// added or discarded since the editor was last open. The edit itself stays.
import { blockRanges, deleteBlock, insertBlock, MAX_BLOCKS, pruneAssets, rippleOverlays, type MediaAsset, type VideoDocument } from '../../../../lib/edit-document';
import type { Brief } from '../../../../lib/brief-library';
import { knownAspect } from '../../../../lib/media-aspect';
import { orderClips, recordToDoc, type RecordClip } from './model';

/** New clips appended to the editor's timeline, in the order they were filmed. */
export function appendClips(doc: VideoDocument, clips: RecordClip[]): VideoDocument {
  const { doc: extra } = recordToDoc(clips, null);
  // Text over the whole video stays over the whole video, new clips included.
  return rippleOverlays(doc, { ...doc, assets: [...doc.assets, ...extra.assets], blocks: [...doc.blocks, ...extra.blocks] });
}

/**
 * Back from the editor to the camera and Next again: the edit is kept. Clips
 * discarded since go with their cuts, and each new clip lands after the clip
 * filmed before it.
 */
export function syncClips(doc: VideoDocument, clips: RecordClip[], handed: Set<string>, order?: number[], brief?: Brief | null): VideoDocument {
  const now = new Set(clips.map((c) => c.asset.id));
  let next = doc;
  // Every file seen on the way: lining the clips up drops files nothing shows at that moment, and the picture that
  // needs one is placed a step later (Delacruz, 2026-12-15: every clip filmed again, the screenshot never rendered).
  const files = new Map<string, MediaAsset>(doc.assets.map((a) => [a.id, a]));
  for (const b of doc.blocks) if (b.cells.some((c) => handed.has(c.assetId) && !now.has(c.assetId))) next = deleteBlock(next, b.id);
  const ordered = orderClips(clips, order);
  ordered.forEach((clip, i) => {
    if (handed.has(clip.asset.id) || next.blocks.length >= MAX_BLOCKS) return;
    // Filmed again, a clip keeps what the brief put on it: its words on screen, its screenshot or recording.
    const { doc: one } = recordToDoc([clip], brief ?? null, null, { aspect: knownAspect });
    for (const a of one.assets) if (!files.has(a.id)) files.set(a.id, a);
    const prev = i > 0 ? ordered[i - 1].asset.id : null;
    let at = prev ? next.blocks.length : 0;
    for (let k = next.blocks.length - 1; prev && k >= 0; k--) {
      if (next.blocks[k].cells.some((c) => c.assetId === prev)) {
        at = k + 1;
        break;
      }
    }
    const have = new Set(next.assets.map((a) => a.id));
    next = rippleOverlays(next, insertBlock({ ...next, assets: [...next.assets, ...one.assets.filter((a) => !have.has(a.id))] }, one.blocks[0], at));
    const start = blockRanges(next).find((r) => r.block.id === one.blocks[0].id)?.startMs ?? 0;
    const on = new Set(next.overlays.map((o) => o.id));
    const added = one.overlays.filter((o) => !on.has(o.id)).map((o) => ({ ...o, startMs: o.startMs + start, endMs: o.endMs + start }));
    if (added.length) next = { ...next, overlays: [...next.overlays, ...added] };
  });
  if (next === doc) return doc;
  const have = new Set(next.assets.map((a) => a.id));
  return pruneAssets({ ...next, assets: [...next.assets, ...[...files.values()].filter((a) => !have.has(a.id))] });
}
