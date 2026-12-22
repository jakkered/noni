import { describe, expect, it } from 'vitest';

import type { Brief } from './brief-library';
import { briefHook, briefPicks, topPosts, trending, winningFormats } from './inspiration';
import { addDays, dayKey, sunday } from './v2-format';
import type { V2Post } from './v2-posts';

const NOW = new Date(2026, 11, 3);
const stats = { views: 0, likes: 0, saves: 0, comments: 0, shares: 0 };

function post(id: string, over: Partial<V2Post>): V2Post {
  return { id, assignmentId: id, briefId: null, libraryBriefId: null, title: id, creatorId: 'a', creatorName: 'A', state: 'Posted', date: addDays(NOW, -20), format: 'Reel', type: null, views: 0, tiktok: stats, instagram: stats, postUrl: null, earnedCents: 0, mediaPath: null, mediaFormat: 'video', ...over };
}

function brief(id: string, over: Partial<Brief> = {}): Brief {
  return { id, type: 'Talking Head', kind: 'Guided', title: id, notes: '', link: '', by: '', ts: 0, audio: null, clips: null, g: null, lt: null, from: null, caption: '', tags: [], ...over } as Brief;
}

describe('topPosts', () => {
  it('ranks by views gained this week, not by all time views', () => {
    const inWeek = dayKey(sunday(NOW));
    const old = post('old', { views: 90000, daily: { [dayKey(addDays(NOW, -20))]: { views: 90000, instagramViews: 0 } } });
    const hot = post('hot', { views: 5000, daily: { [inWeek]: { views: 5000, instagramViews: 0 } } });
    const top = topPosts([old, hot], 1, NOW);
    expect(top.map((t) => t.post.id)).toEqual(['hot']);
    expect(top[0].views).toBe(5000);
  });

  it('fills a quiet week from the most viewed posts of all time', () => {
    const top = topPosts([post('a', { views: 10 }), post('b', { views: 30 }), post('draft', { views: 99, state: 'Waiting' })], 3, NOW);
    expect(top.map((t) => t.post.id)).toEqual(['b', 'a']);
  });
});

describe('briefPicks', () => {
  it('puts briefs the creator has not made first, then by views, and leaves out outline twins', () => {
    const briefs = [brief('made'), brief('big'), brief('small'), brief('twin', { kind: 'Outline', from: 'big' })];
    const posts = [post('1', { libraryBriefId: 'made', creatorId: 'me', views: 900 }), post('2', { libraryBriefId: 'big', views: 500 }), post('3', { libraryBriefId: 'small', views: 20 })];
    expect(briefPicks(briefs, posts, 'me', 4).map((p) => p.brief.id)).toEqual(['big', 'small', 'made']);
  });
});

describe('trending', () => {
  it('leads with the most viewed posts, each with its brief, then fills with briefs not already on show', () => {
    const briefs = [brief('g'), brief('twin', { kind: 'Outline', from: 'g' }), brief('other'), brief('gone-twin', { kind: 'Outline', from: 'x' })];
    const posts = [post('1', { libraryBriefId: 'twin', views: 900 }), post('2', { libraryBriefId: 'removed', views: 50 })];
    const items = trending(posts, briefs, 'me', 6, NOW);
    expect(items.map((t) => t.key)).toEqual(['p:1', 'p:2', 'b:other', 'b:gone-twin']);
    expect(items[0].brief?.id).toBe('twin');
    expect(items[1].brief).toBeNull();
  });

  it('is only briefs for a campaign with nothing live, and stops at the count', () => {
    const items = trending([], [brief('a', { ts: 3 }), brief('b', { ts: 2 }), brief('c', { ts: 1 })], 'me', 2, NOW);
    expect(items.map((t) => t.key)).toEqual(['b:a', 'b:b']);
  });
});

describe('briefHook', () => {
  const clip = (onScreen: string) => ({ id: 'c', text: '', onScreen, cta: false, green: false, gs: null, doc: null });
  it('is the first on screen line when it is short, else the title', () => {
    expect(briefHook(brief('t', { clips: [clip(' Nobody tells you this about film ')] }))).toBe('Nobody tells you this about film');
    expect(briefHook(brief('t', { clips: [clip('x'.repeat(91))] }))).toBe('t');
    expect(briefHook(brief('t'))).toBe('t');
  });
});

describe('winningFormats', () => {
  const post = (id: string, views: number) => ({ post: { id, assignmentId: `a-${id}`, title: id, libraryBriefId: null } as never, views, platform: 'tiktok' as const, url: `https://www.tiktok.com/@c/video/${id}` });
  const ref = (n: number) => `https://www.tiktok.com/@ref/video/${n}`;
  const made = (n: number, refViews?: number) => ({ id: `b${n}`, kind: 'Guided', title: `ref ${n}`, link: `${ref(n)}?x=1`, g: { refViews } }) as never;

  it('mixes the references and the campaign posts, best first, with a blown up post of ours leading', () => {
    const out = winningFormats([post('small', 2400), post('viral', 40_000)], [made(1, 2_000_000), made(2, 5_000)], [ref(1), ref(2), ref(3)]);
    expect(out.map((t) => t.key)).toEqual(['p:viral', `l:${ref(1)}`, `l:${ref(2)}`, 'p:small', `l:${ref(3)}`]);
  });

  it('leaves out a post of ours under 2,000 views, pinned or not', () => {
    expect(winningFormats([post('test', 132), post('ok', 2000)], [], null).map((t) => t.key)).toEqual(['p:ok']);
    expect(winningFormats([post('test', 132)], [], ['a-test'])).toEqual([]);
  });

  it('gives a reference its guided post and the views it had', () => {
    const [first] = winningFormats([], [made(1, 1200)], [ref(1)]);
    expect(first.kind).toBe('link');
    expect(first.brief?.id).toBe('b1');
    expect(first.views).toBe(1200);
  });

  it('keeps the order the references were given in while none has views', () => {
    expect(winningFormats([], [], [ref(2), ref(1)]).map((t) => t.key)).toEqual([`l:${ref(2)}`, `l:${ref(1)}`]);
  });
});
