import { captionLines, correctCaption, outputWords, readAutoEdit, writeWords, type CaptionLine } from './auto-edit';
import type { VideoDocument } from './edit-document';

export type EditableLine = CaptionLine & { id: string };

export function editableLines(doc: VideoDocument): EditableLine[] {
  if (!doc.subtitles.enabled) return [];
  return captionLines(outputWords(doc)).map((l) => ({ ...l, id: [l.words[0].assetId, l.words[0].index, l.startMs].join(':') }));
}

export const setLineText = correctCaption;

/** The line showing at `ms`, or the next one after it, or the last. */
export function lineNear(lines: readonly EditableLine[], ms: number): EditableLine | null {
  return lines.find((l) => ms < l.endMs) ?? lines[lines.length - 1] ?? null;
}

type Kept = [string, number, number];

/** Words the server already heard for a post (`submissions.transcript`), put on the takes that have none. */
export function withTranscript(doc: VideoDocument, transcript: unknown): VideoDocument {
  const clips = typeof transcript === 'object' && transcript !== null ? (transcript as { clips?: unknown }).clips : null;
  if (!Array.isArray(clips)) return doc;
  const known = readAutoEdit(doc)?.words ?? {};
  const ids = new Set(doc.assets.map((a) => a.id));
  const words: Record<string, Kept[]> = {};
  for (const clip of clips as unknown[]) {
    if (typeof clip !== 'object' || clip === null) continue;
    const { asset_id: id, words: list } = clip as { asset_id?: unknown; words?: unknown };
    if (typeof id !== 'string' || !ids.has(id) || id in known || !Array.isArray(list)) continue;
    words[id] = (list as unknown[]).flatMap((w): Kept[] => {
      const { w: said, s, e } = (w ?? {}) as { w?: unknown; s?: unknown; e?: unknown };
      return typeof said === 'string' && typeof s === 'number' && typeof e === 'number' ? [[said, s, e]] : [];
    });
  }
  return Object.keys(words).length > 0 ? writeWords(doc, words) : doc;
}
