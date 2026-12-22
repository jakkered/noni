/**
 * Sample data for the v2 preview routes (app/dev-preview): seeds the library
 * and post stores so screens can be checked without a session. sampleAnalytics
 * is also what a brand new company sees until its first post: Analytics in
 * full under a Mock data label, Posts behind the blur (FirstPostVeil). It
 * never goes into the company's own data.
 */
import type { AnalyticsDay } from './analytics-api';
import { newClip, outlineTwinId, stText, type Brief, type BriefKind, type BriefType } from './brief-library';

import { useLibStore } from './brief-library-api';
import { addDays, dayKey, parseDayKey, today } from './v2-format';
import { useV2Data, type V2Creator, type V2Post } from './v2-posts';

const CREATORS: V2Creator[] = [
  { id: 'fab', name: 'Fabrizio', handle: '@fabri.fv', photo: null, tone: 'blue', posts: 0, views: 0, earnedCents: 0 },
  { id: 'elan', name: 'Elan', handle: '@elan.plays', photo: null, tone: 'purple', posts: 0, views: 0, earnedCents: 0 },
  { id: 'jacob', name: 'Jacob', handle: '@jacobfilm', photo: null, tone: 'green', posts: 0, views: 0, earnedCents: 0 },
  { id: 'maya', name: 'Maya', handle: '@maya.pitch', photo: null, tone: 'amber', posts: 0, views: 0, earnedCents: 0 },
];

const TITLES = [
  '5 things film reveals that your coach misses',
  'How to track your sprint speed from one phone video',
  'Why your first touch looks slow on camera',
  'What a $40 tripod does for your highlight reel',
  '3 passes scouts rewind every time',
  'How I found my weak foot stat in 2 minutes',
  'Stop filming from the sideline. Do this instead',
  'The one number every striker should know',
  'How to send film a coach actually opens',
  'Reacting to my own heat map',
  'Things nobody tells you about getting scouted',
  'Your off ball runs, scored',
  'How to film a full match on a phone',
  'Why 90 minutes of film gets closed in 10 seconds',
  '4 myths about getting recruited',
  'How to cut a 3 minute reel from a full game',
  'The pass map that got me a trial',
  'What coaches look at first on FieldVision',
  'Recovery speed: the stat nobody films',
  'How to tag your best plays in one tap',
  'My recruiting week, start to finish',
];

const SCRIPT = {
  hook: 'If a coach closes your film in ten seconds, it is not your fault. Nobody told you these five things.',
  points: ['Your off ball runs', 'Where you look before the pass', 'How fast you recover', 'Your first touch under pressure', 'Who you pass to when tired'],
  close: 'FieldVision scores all five from one phone video. Link in bio.',
};

function stats(views: number, share: number) {
  const v = Math.round(views * share);
  return { views: v, likes: Math.round(v * 0.071), comments: Math.round(v * 0.006), shares: Math.round(v * 0.009), saves: Math.round(v * 0.012) };
}

function samplePosts(): V2Post[] {
  const t0 = today();
  const out: V2Post[] = [];
  const states = ['Posted', 'Posted', 'Approved', 'Waiting', 'Recording', 'Posted', 'Changes requested'] as const;
  // Five weeks back to today, three posts a day across the creators.
  for (let d = 34; d >= -3; d--) {
    const date = addDays(t0, -d);
    for (let k = 0; k < 3; k++) {
      const i = (d + 3) * 3 + k;
      const c = CREATORS[i % 4];
      const state = d > 0 ? (i % 11 === 0 ? 'Changes requested' : 'Posted') : d === 0 ? states[k] : 'Recording';
      if (date > t0 && state === 'Posted') continue;
      // Most posts land in the low thousands; a few take off.
      const views = state === 'Posted' ? Math.round(1800 + Math.pow(rnd(i + 3), 4) * 118000) : 0;
      out.push({
        id: `p${d}-${k}`,
        assignmentId: `p${d}-${k}`,
        briefId: null,
        libraryBriefId: null,
        title: TITLES[(i * 5) % TITLES.length],
        creatorId: c.id,
        creatorName: c.name,
        state,
        date,
        format: k === 2 ? 'Slideshow' : 'Reel',
        type: k === 2 ? 'Slideshow' : (['Talking Head', 'Long Text', 'Greenscreen'] as const)[i % 3],
        views,
        tiktok: stats(views, 1 - (0.2 + rnd(i + 17) * 0.45)),
        instagram: stats(views, 0.2 + rnd(i + 17) * 0.45),
        postUrl: state === 'Posted' ? `https://www.tiktok.com/${c.handle}/video/${7200000000000 + i}` : null,
        earnedCents: state === 'Posted' ? 4000 : 0,
        // A stock photo stands in for the post's frame.
        mediaPath: state === 'Posted' ? `https://picsum.photos/seed/noni-${i % 40}/360/560` : null,
        mediaFormat: state === 'Posted' || k === 2 ? 'photo_carousel' : 'video',
      });
    }
  }
  return out;
}

/** A steady number in [0, 1) for a seed, so the sample looks the same on every load. */
function rnd(n: number): number {
  const v = Math.sin(n * 12.9898) * 43758.5453;
  return v - Math.floor(v);
}

function sampleDays(posts: V2Post[]): AnalyticsDay[] {
  const t0 = today();
  const days: AnalyticsDay[] = [];
  for (let i = 83; i >= 0; i--) {
    const d = addDays(t0, -i);
    const key = dayKey(d);
    const ids = posts.filter((p) => p.state === 'Posted' && dayKey(p.date) === key).map((p) => p.id);
    // Growing week over week, busier midweek, with the odd post that takes off.
    const grown = 16000 + (83 - i) * 950;
    const weekday = [0.8, 1, 0.95, 1.25, 1.1, 0.9, 0.7][d.getDay()];
    const spike = rnd(i + 7) > 0.92 ? 2.4 : 1;
    const views = Math.round(grown * weekday * (0.72 + rnd(i) * 0.56) * spike);
    // Accounts and sales trail views by a day.
    const pull = i < 83 ? (days[days.length - 1].views + views) / 2 : views;
    const signups = Math.round((pull / 2400) * (0.7 + rnd(i + 31) * 0.6));
    const salesCents = Math.round(signups * 2900 * (0.6 + rnd(i + 53) * 0.8));
    // Instagram carries a third to a half of the views, more on some days.
    const instagramViews = Math.round(views * (0.28 + rnd(i + 71) * 0.24));
    days.push({ day: key, views, instagramViews, signups, salesCents, postIds: ids });
  }
  return days;
}

function sampleBriefs(): Brief[] {
  const rows: [BriefType, BriefKind, string, string, number][] = [
    ['Talking Head', 'Guided', '5 things film reveals that your coach misses', 'Hook: name the problem in one line.\nMiddle: five quick points, one example each.\nClose: FieldVision scores all five from one phone video.', 2],
    ['Slideshow', 'Guided', 'How to film a full match on a phone', 'Slide 1: the mistake everyone makes.\nSlides 2 to 5: tripod, angle, zoom, battery.\nLast slide: link in bio.', 5],
    ['Long Text', 'Outline', 'Why 90 minutes of film gets closed in 10 seconds', 'Text on screen with a calm voiceover. Lead with the ten second stat, end on the FieldVision cut.', 9],
    ['Greenscreen', 'Guided', 'Reacting to my own heat map', 'Creator over the FieldVision heat map screenshot. Point at the cold zones, laugh at the sideline camping.', 24],
    ['Talking Head', 'Outline', 'The one number every striker should know', 'Keep it under 20 seconds. Say the number early, explain it once, plug at the end.', 26],
    ['Slideshow', 'Outline', '4 myths about getting recruited', 'One myth per slide, the truth under it in smaller text. Last slide is the app.', 48],
    ['Long Text', 'Guided', 'How to send film a coach actually opens', 'Clip: Coaches open one in ten links. Send a 40 second reel, not a full match, and put the score in the file name.', 72],
    ['Greenscreen', 'Outline', 'What coaches look at first on FieldVision', 'Creator over the dashboard. Walk through the first three stats a coach sees.', 96],
  ];
  const out: Brief[] = [];
  rows.forEach(([type, kind, title, notes, hours], i) => {
    const id = `b${i}`;
    const ts = Date.now() - hours * 36e5;
    const base: Brief = { id, type, kind, title, notes, link: '', by: 'Sam', ts, audio: null, clips: null, g: null, lt: null, from: null, caption: '', tags: [] };
    if (kind === 'Guided') {
      const clips =
        type === 'Long Text'
          ? [newClip('', { onScreen: `${title}\n\nA short story on screen for six seconds.` })]
          : [SCRIPT.hook, ...SCRIPT.points.slice(0, 3), SCRIPT.close].map((text, k, a) => newClip(text, { onScreen: k === 0 ? title : k === a.length - 1 ? 'FieldVision scores your film' : `${k}. ${text}`, cta: k === a.length - 1 }));
      base.clips = type === 'Greenscreen' ? clips.map((c) => ({ ...c, green: true, gs: { src: 'gs-3', label: 'Heat map', kind: 'video', dur: 12 } })) : clips;
      base.audio = { mode: i === 1 ? 'pick' : 'creator', track: i === 1 ? { id: 't1', title: 'golden hour', artist: 'JVKE', dur: 212 } : null };
      if (type !== 'Long Text') base.caption = `${title}. FieldVision scores your film from one phone video.`;
      if (type !== 'Long Text') base.tags = ['#collegesoccer', '#soccerrecruiting'];
      if (type === 'Slideshow') base.clips[base.clips.length - 1].doc = { texts: [stText('FieldVision scores your film', { y: 22, size: 20 })], overlays: [{ id: 'prod', x: 50, y: 62, w: 58, src: 'grad:app', label: 'App screen' }] };
      out.push(base);
      out.push({ ...base, id: outlineTwinId(id), kind: 'Outline', clips: null, g: null, audio: null, caption: '', tags: [], ts: ts - 1, from: id });
    } else {
      out.push(base);
    }
  });
  return out;
}

/** Splits each day's views over the posts live by then: mostly the new ones, now and then an old one that takes off. */
function sampleDaily(posts: V2Post[], days: AnalyticsDay[]): void {
  const live = posts.filter((p) => p.state === 'Posted');
  for (const p of live) p.daily = {};
  days.forEach((d, i) => {
    const on = live.filter((p) => dayKey(p.date) <= d.day);
    if (on.length === 0) return;
    const day = parseDayKey(d.day).getTime();
    const weights = on.map((p, k) => {
      const age = Math.round((day - p.date.getTime()) / 864e5);
      return (rnd(i * 31 + k) > 0.97 ? 30 : 1) * (0.3 + rnd(i * 7 + k * 13)) / (1 + age * 0.6);
    });
    const total = weights.reduce((n, w) => n + w, 0);
    on.forEach((p, k) => {
      const share = weights[k] / total;
      const views = Math.round(d.views * share);
      if (views <= 0 || !p.daily) return;
      p.daily[d.day] = { views, instagramViews: Math.round((d.instagramViews ?? 0) * share) };
    });
  });
}

/** Sample posts, creators and day by day numbers for the analytics screens. */
export function sampleAnalytics(): { posts: V2Post[]; creators: V2Creator[]; days: AnalyticsDay[] } {
  const posts = samplePosts();
  const creators = CREATORS.map((c) => {
    const mine = posts.filter((p) => p.creatorId === c.id && p.state === 'Posted');
    return { ...c, posts: mine.length, views: mine.reduce((n, p) => n + p.views, 0), earnedCents: mine.length * 4000 };
  });
  const days = sampleDays(posts);
  sampleDaily(posts, days);
  return { posts, creators, days };
}

/**
 * A team mid week for the Posts > Progress preview: seven creators at 2 posts a
 * day, from one who never misses to one who went quiet, one warming up and one
 * still setting up.
 */
export function sampleTeam(): { posts: V2Post[]; creators: V2Creator[]; perDay: number } {
  const t0 = today();
  const names: [string, string, string][] = [
    ['adri', 'Adrianna Rodger', '@adianna.memes'],
    ['jess', 'Jessie James', '@jessie.memes'],
    ['rya', 'Rya Turner', '@rya.memes'],
    ['noah', 'Noah Kim', '@noahk'],
    ['lena', 'Lena Ortiz', '@lena.clips'],
    ['sam', 'Sam Brooks', '@sambrooks'],
    ['zoe', 'Zoe Hart', '@zoehart'],
  ];
  // Posts sent on each of the last seven days, oldest first; today last.
  const sent: Record<string, number[]> = { adri: [2, 2, 2, 3, 2, 2, 1], jess: [2, 1, 2, 2, 0, 2, 2], rya: [2, 2, 0, 0, 1, 0, 0], noah: [0, 0, 0, 2, 2, 2, 0], lena: [1, 2, 2, 2, 2, 1, 2] };
  const tones = ['blue', 'purple', 'green', 'amber', 'pink'] as const;
  const creators: V2Creator[] = names.map(([id, name, handle], i) => ({
    id, name, handle, photo: `https://i.pravatar.cc/120?img=${i + 20}`, tone: tones[i % tones.length], posts: 0, views: 0, earnedCents: 0,
    posting: id !== 'zoe' && id !== 'sam',
    startDate: id === 'noah' ? addDays(t0, -3) : addDays(t0, -30),
    warmupEndsAt: id === 'sam' ? new Date(Date.now() + 23 * 3600e3).toISOString() : null,
  }));
  const posts: V2Post[] = [];
  for (const [id, days] of Object.entries(sent)) {
    days.forEach((n, i) => {
      const date = addDays(t0, i - 6);
      for (let k = 0; k < n; k++) {
        const seed = posts.length;
        const state = i === 6 ? (k === 0 ? 'Posted' : 'Waiting') : 'Posted';
        const views = state === 'Posted' ? Math.round(1500 + rnd(seed + 5) * 24000) : 0;
        posts.push({
          id: `t-${id}-${i}-${k}`, assignmentId: `t-${id}-${i}-${k}`, briefId: null, libraryBriefId: null, title: TITLES[seed % TITLES.length], creatorId: id, creatorName: names.find((x) => x[0] === id)?.[1] ?? '', state, date, sentDay: date,
          format: 'Reel', type: 'Talking Head', views, tiktok: stats(views, 0.6), instagram: stats(views, 0.4), postUrl: state === 'Posted' ? `https://www.tiktok.com/@${id}/video/${7300000000000 + seed}` : null, postUrls: state === 'Posted' ? { tiktok: `https://www.tiktok.com/@${id}/video/${7300000000000 + seed}`, instagram: `https://www.instagram.com/reel/sample${seed}/` } : undefined, earnedCents: 0,
          mediaPath: `https://picsum.photos/seed/noni-t${seed % 40}/360/560`, mediaFormat: 'photo_carousel',
        });
      }
    });
  }
  return { posts, creators, perDay: 2 };
}

let seeded = false;
/** Seed both stores once. Call from a dev preview route. */
export function seedPreviewData(): void {
  if (seeded) return;
  seeded = true;
  useV2Data.getState().seed({ ...sampleAnalytics(), accountsConnected: true, salesConnected: true });
  useLibStore.getState().seed(sampleBriefs());
}
