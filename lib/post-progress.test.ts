import { describe, expect, it } from 'vitest';

import { teamDay, teamProgress, weekProgress } from './post-progress';
import { addDays, sunday } from './v2-format';
import type { V2Creator, V2Post } from './v2-posts';

// A Thursday, so the week has days behind it and days ahead.
const now = addDays(sunday(new Date(2026, 11, 3)), 4);

function post(creatorId: string, daysAgo: number, state: V2Post['state'] = 'Posted', sentDaysAgo?: number): V2Post {
  return {
    id: `${creatorId}-${daysAgo}-${Math.random()}`, assignmentId: null, briefId: null, libraryBriefId: null, title: 'Post', creatorId, creatorName: creatorId, state,
    date: addDays(now, -daysAgo), sentDay: sentDaysAgo === undefined ? null : addDays(now, -sentDaysAgo), format: 'Reel', type: null, views: 0,
    tiktok: { views: 0, likes: 0, saves: 0, comments: 0, shares: 0 }, instagram: { views: 0, likes: 0, saves: 0, comments: 0, shares: 0 },
    postUrl: null, earnedCents: 0, mediaPath: null, mediaFormat: 'video',
  };
}

function creator(id: string, extra: Partial<V2Creator> = {}): V2Creator {
  return { id, name: id, handle: null, photo: null, tone: 'blue', posts: 0, views: 0, earnedCents: 0, posting: true, startDate: addDays(now, -30), ...extra };
}

describe('weekProgress', () => {
  it('counts a post on the day it was sent, in review or live, and never one sent back or still a draft', () => {
    const posts = [post('a', 0, 'Waiting', 1), post('a', 1), post('a', 0, 'Changes requested'), post('a', 0, 'Recording')];
    const w = weekProgress(posts, { perDay: 2, start: addDays(now, -30), now });
    expect(w.days[3].count).toBe(2);
    expect(w.days[3].status).toBe('done');
    expect(w.today?.count).toBe(0);
    expect(w.today?.status).toBe('open');
    expect(w.done).toBe(2);
  });

  it('is behind by what past days missed, never by today or the days ahead', () => {
    const w = weekProgress([post('a', 2)], { perDay: 2, start: addDays(now, -30), now });
    // Sun, Mon missed (4), Tue one short (1), Wed missed (2).
    expect(w.behind).toBe(7);
    expect(w.target).toBe(14);
    expect(w.days.map((d) => d.status)).toEqual(['missed', 'missed', 'part', 'missed', 'open', 'ahead', 'ahead']);
  });

  it('asks nothing of the days before the creator started', () => {
    const w = weekProgress([], { perDay: 2, start: addDays(now, -1), now });
    expect(w.days.slice(0, 3).every((d) => d.status === 'off' && d.target === 0)).toBe(true);
    expect(w.behind).toBe(2);
    expect(w.target).toBe(8);
  });

  it('counts a creator who posted before their start date as started', () => {
    const w = weekProgress([post('a', 4)], { perDay: 2, start: addDays(now, 1), now });
    expect(w.today?.target).toBe(2);
    expect(w.today?.status).toBe('open');
    // No post yet: nothing is due until the start date.
    expect(weekProgress([], { perDay: 2, start: addDays(now, 1), now }).today?.target).toBe(0);
  });

  it('starts a creator with no start date on their first post, or today', () => {
    expect(weekProgress([], { perDay: 2, now }).behind).toBe(0);
    expect(weekProgress([post('a', 2)], { perDay: 2, now }).behind).toBe(3);
  });
});

describe('posting days', () => {
  // now is a Thursday; the week runs Sunday to Saturday.
  const weekdays = [1, 2, 3, 4, 5];

  it('asks nothing at the weekend of a Monday to Friday campaign', () => {
    const w = weekProgress([], { perDay: 2, days: weekdays, start: addDays(now, -30), now });
    expect(w.days.map((d) => d.status)).toEqual(['off', 'missed', 'missed', 'missed', 'open', 'ahead', 'off']);
    expect(w.target).toBe(10);
    // Monday, Tuesday and Wednesday; Sunday was never due.
    expect(w.behind).toBe(6);
  });

  it('counts a weekend post as a bonus, never a shortfall', () => {
    const w = weekProgress([post('a', 4)], { perDay: 2, days: weekdays, start: addDays(now, -30), now });
    expect(w.days[0].status).toBe('done');
    expect(w.days[0].target).toBe(0);
    expect(w.done).toBe(0);
  });

  it('uses what each creator signed over the campaign', () => {
    const rows = teamProgress([creator('signed', { perDay: 1, postDays: [1, 2, 3, 4, 5] }), creator('older')], [], { perDay: 2, now });
    const by = new Map(rows.map((r) => [r.creator.id, r]));
    expect(by.get('signed')?.target).toBe(5);
    expect(by.get('older')?.target).toBe(14);
  });
});

describe('teamProgress', () => {
  it('puts the creators who need a look first and those still setting up last', () => {
    const creators = [creator('steady'), creator('quiet'), creator('new', { posting: false }), creator('warm', { warmupEndsAt: new Date().toISOString() })];
    const posts = [0, 1, 2, 3, 4].flatMap((d) => [post('steady', d), post('steady', d)]);
    const rows = teamProgress(creators, posts, { perDay: 2, now });
    expect(rows.map((r) => r.creator.id)).toEqual(['quiet', 'steady', 'warm', 'new']);
    expect(rows.map((r) => r.phase)).toEqual(['posting', 'posting', 'warming', 'setup']);
    // Thursday: only the two with posts due count toward the team's day.
    expect(teamDay(rows, 4)).toEqual({ count: 2, target: 4 });
  });
});
