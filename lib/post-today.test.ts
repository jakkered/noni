import { describe, expect, it } from 'vitest';

import { postLabel, todaysPosts, weekProgress } from './post-progress';
import { parseDayKey } from './v2-format';
import type { V2Post } from './v2-posts';

// The five Inkbound posts of 2026-12-17: sent on other days, all due today.
const now = new Date(2026, 11, 17, 16, 30);
const post = (id: string, sent: string, at: [number, number], more: Partial<V2Post> = {}): V2Post =>
  ({ id, assignmentId: id, title: id, state: 'Approved', date: parseDayKey('2026-12-17'), forDay: parseDayKey('2026-12-17'), sentDay: parseDayKey(sent), publishAt: new Date(2026, 11, 17, ...at), ...more }) as V2Post;
const seb = [post('redo', '2026-12-16', [15, 34], { state: 'Posted', publishAt: null }), post('reel', '2026-12-14', [17, 11]), post('ranks', '2026-12-16', [20, 17])];
const fabri = [post('old', '2026-12-14', [16, 10]), post('new', '2026-12-15', [18, 2])];

describe("today's posts", () => {
  it('holds every approved post due today, live ones first, then in the order they go out', () => {
    expect(todaysPosts([...fabri, ...seb], now).map((p) => p.id)).toEqual(['redo', 'old', 'reel', 'new', 'ranks']);
  });
  it('puts one that did not post first, whatever day it was for, and leaves out another day and the queue', () => {
    const failed = post('failed', '2026-12-10', [10, 0], { notPosted: true, publishAt: new Date(2026, 11, 11, 10) });
    const monday = post('monday', '2026-12-16', [0, 0], { publishAt: new Date(2026, 11, 21, 13) });
    const waiting = post('waiting', '2026-12-17', [18, 0], { state: 'Waiting' });
    expect(todaysPosts([monday, waiting, ...fabri, failed], now).map((p) => p.id)).toEqual(['failed', 'old', 'new']);
  });
  it("shows them all on the creator's own today", () => {
    const of = (posts: V2Post[]) => weekProgress(posts, { perDay: 1, days: [1, 2, 3, 4, 5], now: parseDayKey('2026-12-17') }).today?.posts.map((p) => p.id);
    expect(of(seb)).toEqual(['redo', 'reel', 'ranks']);
    expect(of(fabri)).toEqual(['old', 'new']);
  });
  it('says where each one stands, and never In review once approved', () => {
    expect(seb.map((p) => postLabel(p, now))).toEqual(['Live', '5:11 PM', '8:17 PM']);
    expect(postLabel(fabri[0], now)).toBe('Posting');
    expect(postLabel(post('x', '2026-12-16', [0, 0], { publishAt: new Date(2026, 11, 21, 13) }), now)).toBe('Mon 1:00 PM');
    expect(postLabel(post('x', '2026-12-16', [10, 0], { notPosted: true }), now)).toBe('Not posted');
  });
});
