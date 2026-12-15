// The captions as lines that can be changed. A line is the words heard in the
// takes, grouped the way the render groups them; changing its text changes
// those words where they are kept, each with the time it is said, so the
// preview and the finished video both show it, through every trim and cut.
import { captionGroups, placedWords, readAutoEdit, writeWords, type CaptionLine, type PlacedWord } from './auto-edit';
import type { VideoDocument } from './edit-document';

export type EditableLine = CaptionLine & { id: string; words: PlacedWord[] };

/** Every caption line of the video, in order. Empty while captions are off or nobody has been heard yet. */
export function editableLines(doc: VideoDocument): EditableLine[] {
  if (!doc.subtitles.enabled) return [];
  return captionGroups(placedWords(doc)).map((l) => ({ ...l, id: `${l.words[0].takeId}:${l.words[0].at}:${l.startMs}` }));
}

/** The line showing at `ms`, or the next one after it, or the last. */
export function lineNear(lines: readonly EditableLine[], ms: number): EditableLine | null {
  return lines.find((l) => ms < l.endMs) ?? lines[lines.length - 1] ?? null;
}

type Kept = [string, number, number];

/** `words` spread over a stretch of time, each as long as its letters. */
function spread(words: string[], start: number, end: number): Kept[] {
  const weight = words.map((w) => w.length + 1);
  const total = weight.reduce((a, b) => a + b, 0);
  let at = start;
  return words.map((w, i): Kept => {
    const from = at;
    at = i === words.length - 1 ? end : at + ((end - start) * weight[i]) / total;
    return [w, Math.round(from), Math.round(at)];
  });
}

/**
 * The document with one line saying `text`. Words that stay keep their own
 * times; words that changed share the time of the ones they replace. An empty
 * text takes the line away. The same document comes back when nothing changed.
 */
export function setLineText(doc: VideoDocument, line: EditableLine, text: string): VideoDocument {
  const state = readAutoEdit(doc);
  if (!state) return doc;
  const next = text.trim().split(/\s+/).filter(Boolean);
  const old = line.words;
  if (next.join(' ') === old.map((w) => w.w).join(' ')) return doc;

  let head = 0;
  while (head < old.length && head < next.length && old[head].w === next[head]) head += 1;
  let tail = 0;
  while (tail < old.length - head && tail < next.length - head && old[old.length - 1 - tail].w === next[next.length - 1 - tail]) tail += 1;
  // Words only added: they share the time of the word beside them.
  if (next.length > 0 && head + tail === old.length) {
    if (head > 0) head -= 1;
    else tail -= 1;
  }
  const gone = old.slice(head, old.length - tail);
  const came = next.slice(head, next.length - tail);
  if (gone.length === 0) return doc;

  const words: Record<string, Kept[]> = {};
  const takes = [...new Set(gone.map((w) => w.takeId))];
  for (const takeId of takes) {
    const list = state.words[takeId] ?? [];
    const out = new Set(gone.filter((w) => w.takeId === takeId).map((w) => w.at));
    const first = Math.min(...out);
    const last = Math.max(...out);
    // The same number of words: each takes the time of the one it replaces. Otherwise they share the whole stretch,
    // in the take the change starts in.
    const own =
      came.length === gone.length
        ? gone.flatMap((w, i): Kept[] => (w.takeId === takeId ? [[came[i], list[w.at][1], list[w.at][2]]] : []))
        : takeId === takes[0] && came.length > 0
          ? spread(came, list[first][1], list[last][2])
          : [];
    words[takeId] = [...list.slice(0, first), ...own, ...list.slice(first).filter((_, i) => !out.has(first + i))];
  }
  return writeWords(doc, words);
}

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
