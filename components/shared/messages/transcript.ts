// Walk from the newest message back. Unseen rows get a provisional height
// until laid out. Never mount an entire thread of full-size photos to measure it.
export function transcriptPage(
  rows: readonly { id: string; media?: { kind: string } | null }[],
  heights: ReadonlyMap<string, number>,
  room: number,
  before?: string,
) {
  const boundary = before ? rows.findIndex((m) => m.id === before) : -1;
  const end = boundary > 0 ? boundary : rows.length;
  let start = end;
  let used = 0;
  while (start > 0) {
    const row = rows[start - 1];
    const height = heights.get(row.id) ?? (row.media?.kind === 'image' ? 240 : 76);
    const next = used + height + (start === end ? 0 : 2);
    if (next > room && start < end) break;
    used = next;
    start--;
  }
  return { start, end, overflow: Math.max(0, used - room) };
}
