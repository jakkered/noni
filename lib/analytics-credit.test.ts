import { describe, expect, it, vi } from 'vitest';

import { viewsGainedByDay, type AnalyticsPost } from './analytics-api';

vi.mock('./supabase', () => ({ supabase: {} }));

const at = (day: string, hour = 12) => {
  return new Date(`${day}T${String(hour).padStart(2, '0')}:00:00-05:00`).getTime();
};

function post(id: string, creatorId: string, day: string, snaps: [string, number][]): AnalyticsPost {
  const stats = { views: 0, likes: 0, saves: 0, comments: 0, shares: 0 };
  return {
    id, assignmentId: id, briefId: null, libraryBriefId: null, title: id, creatorId, creatorName: creatorId, creatorFirst: creatorId,
    format: 'video', day, views: snaps.at(-1)?.[1] ?? 0, earnedCents: 0, tiktok: stats, instagram: stats, postUrl: null,
    series: [snaps.map(([d, views]) => ({ t: at(d), views }))],
  };
}

describe('viewsGainedByDay', () => {
  it('puts each gain on the day of the snapshot that saw it', () => {
    const p = post('a', 'c', '2026-11-01', [['2026-11-01', 100], ['2026-11-02', 250], ['2026-11-04', 400]]);
    const m = viewsGainedByDay([p]);
    expect(m.get('2026-11-01')).toBe(100);
    expect(m.get('2026-11-02')).toBe(150);
    expect(m.get('2026-11-03')).toBeUndefined();
    expect(m.get('2026-11-04')).toBe(150);
  });

  it('does not lose or double count growth around a snapshot that dips', () => {
    const p = post('a', 'c', '2026-11-01', [['2026-11-01', 100], ['2026-11-02', 40], ['2026-11-03', 130]]);
    const m = viewsGainedByDay([p]);
    expect([...m.values()].reduce((n, v) => n + v, 0)).toBe(130);
    expect(m.get('2026-11-03')).toBe(30);
  });
});
