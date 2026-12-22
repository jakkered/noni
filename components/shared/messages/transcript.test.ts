import { describe, expect, it } from 'vitest';

import { transcriptPage } from './transcript';

describe('chat pages', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ id: String(i), media: { kind: 'image' } }));

  it('mounts only the last page of photos and walks back without dropping messages', () => {
    const current = transcriptPage(rows, new Map(), 700);
    expect(current).toEqual({ start: 498, end: 500, overflow: 0 });
    expect(transcriptPage(rows, new Map(), 700, rows[current.start].id)).toEqual({ start: 496, end: 498, overflow: 0 });
  });

  it('reflows after measurements, including one message taller than the whole page', () => {
    const heights = new Map([['499', 700], ['498', 45]]);
    expect(transcriptPage(rows, heights, 750)).toEqual({ start: 498, end: 500, overflow: 0 });
    expect(transcriptPage(rows, heights, 400)).toEqual({ start: 499, end: 500, overflow: 300 });
    expect(transcriptPage([], heights, 400)).toEqual({ start: 0, end: 0, overflow: 0 });
  });
});
