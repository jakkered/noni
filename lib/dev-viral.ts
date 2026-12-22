/**
 * Dev only: a few of TikTok's most viewed videos, standing in for a campaign's top performers so Home's frames can be
 * designed against real thumbnails and real links. Nothing here ships: only __DEV__ code reads it.
 *
 * A TikTok cover link is signed and runs out within days, so none is kept here: each video's page is read once a
 * session and its cover taken from it. A read that fails leaves the frame on its flat color.
 */
import { useEffect, useState } from 'react';

import type { Winner } from './inspiration';
import { today } from './v2-format';
import type { V2Post } from './v2-posts';

/** Checked live on 2026-12-06; views as TikTok showed them that day. */
const VIRAL: { url: string; title: string; by: string; views: number }[] = [
  { url: 'https://www.tiktok.com/@zachking/video/6768504823336815877', title: 'They rejected my application to Hogwarts', by: 'Zach King', views: 2_400_000_000 },
  { url: 'https://www.tiktok.com/@zachking/video/6749520869598481669', title: 'Glass half full or half empty', by: 'Zach King', views: 968_700_000 },
  { url: 'https://www.tiktok.com/@420doggface208/video/6876424179084709126', title: 'Morning vibe', by: 'Nathan Apodaca', views: 99_900_000 },
  { url: 'https://www.tiktok.com/@khaby.lame/video/7137423965982592302', title: 'Khaby Lame', by: 'Khaby Lame', views: 22_000_000 },
  { url: 'https://www.tiktok.com/@sebastianlarrazabal/video/7393493914365332741', title: 'The most followed TikTokers', by: 'Sebastián Larrazábal', views: 4_800_000 },
  { url: 'https://www.tiktok.com/@keeansocial/video/7146295035674512686', title: 'How did Khaby Lame get so famous?', by: 'Keean', views: 224_800 },
  { url: 'https://www.tiktok.com/@dexerto/video/7150720876135091461', title: 'MrBeast on Khaby Lame', by: 'Dexerto', views: 177_300 },
];

/** Dev only: a real video on each platform for the sample post to open. Checked 2026-12-06. */
export const DEMO_LINKS = {
  tiktok: 'https://www.tiktok.com/@zachking/video/6768504823336815877',
  instagram: 'https://www.instagram.com/reel/DKw2J6TMZd7/',
  facebook: 'https://www.facebook.com/UniversalOrlandoResort/videos/2953629994877785/',
  youtube: 'https://www.youtube.com/watch?v=5nBAD61NZ80',
};

/** Dev only: sample numbers for the sample post on each platform. */
export const DEMO_STATS = {
  tiktok: { views: 2_400_000_000, likes: 3_100_000, comments: 41_200, shares: 96_000, saves: 210_000 },
  instagram: { views: 1_200_000, likes: 84_300, comments: 1_900, shares: 5_200, saves: 12_400 },
  facebook: { views: 318_000, likes: 9_600, comments: 742, shares: 2_100, saves: 0 },
  youtube: { views: 2_600_000, likes: 51_800, comments: 3_400, shares: 0, saves: 0 },
};

const BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const covers = new Map<string, Promise<string | null>>();

function cover(url: string): Promise<string | null> {
  let job = covers.get(url);
  if (!job) {
    job = fetch(url, { headers: { 'User-Agent': BROWSER } })
      .then((r) => r.text())
      .then((html) => {
        const hit = /"cover":"([^"]+)"/.exec(html);
        return hit ? (JSON.parse(`"${hit[1]}"`) as string) : null;
      })
      .catch(() => null);
    covers.set(url, job);
  }
  return job;
}

const NO_STATS = { views: 0, likes: 0, comments: 0, shares: 0, saves: 0 };

/** The viral videos as winners, each with its cover once it is read. Empty when `on` is false. */
export function useViralWinners(on: boolean): Winner[] {
  const [got, setGot] = useState<Record<string, string | null>>({});
  useEffect(() => {
    if (!on) return;
    let live = true;
    for (const v of VIRAL) {
      void cover(v.url).then((c) => {
        if (live) setGot((all) => ({ ...all, [v.url]: c }));
      });
    }
    return () => {
      live = false;
    };
  }, [on]);
  if (!on) return [];
  return VIRAL.map((v, i): Winner => {
    const post: V2Post = {
      id: `viral-${i}`, assignmentId: null, briefId: null, libraryBriefId: null, title: v.title, creatorId: null, creatorName: v.by, state: 'Posted', date: today(),
      format: 'Reel', type: 'Talking Head', views: v.views, tiktok: { ...NO_STATS, views: v.views }, instagram: NO_STATS, postUrl: v.url, postUrls: { tiktok: v.url },
      earnedCents: 0, mediaPath: got[v.url] ?? null, mediaFormat: 'photo_carousel',
    };
    return { post, platform: 'tiktok', views: v.views, url: v.url };
  });
}
