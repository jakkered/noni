import { assertEquals } from 'jsr:@std/assert@1';
import { readPost } from './readPost.ts';

const native = '7589354440000000001';
const post = { requestId: 'job', platform: 'tiktok', postUrl: `https://www.tiktok.com/@account/video/${native}`, profile: 'owner' };

Deno.test('a missing reading retries the original TikTok id without numeric rounding', async () => {
  const urls: URL[] = [];
  const metrics = await readPost(post, (url) => {
    urls.push(url);
    if (urls.length === 1) return Promise.resolve(null);
    return Promise.resolve({ platforms: { tiktok: { platform_post_id: native, post_metrics: { views: 950 } } } });
  });
  assertEquals(metrics?.views, 950);
  assertEquals(urls[0].pathname.endsWith('/job'), true);
  assertEquals(Object.fromEntries(urls[1].searchParams), { platform: 'tiktok', platform_post_id: native, user: 'owner' });
});

Deno.test('Instagram uses the media ID, never the permalink shortcode or a profile count', async () => {
  const metrics = await readPost({ ...post, platform: 'instagram', postUrl: 'https://instagram.com/reel/ABC/' }, (url) => {
    if (url.pathname.endsWith('/job')) {
      return Promise.resolve({ platforms: { instagram: { platform_post_id: '123', post_metrics_error: 'missing', profile_snapshot_latest: { views: 900 } } } });
    }
    if (url.pathname.endsWith('/media')) return Promise.resolve({ media: [] });
    assertEquals(url.searchParams.get('platform_post_id'), '123');
    return Promise.resolve({ platforms: { instagram: { platform_post_id: '123', post_metrics: { views: 84 } } } });
  });
  assertEquals(metrics?.views, 84);
});

Deno.test('rejects mismatched platform ids, request ids and owners even with plausible views', async () => {
  const platforms = { tiktok: { platform_post_id: native, post_metrics: { views: 70 } } };
  for (const response of [
    { post: { request_id: 'other' }, platforms },
    { post: { profile_username: 'other' }, platforms },
    { platforms: { tiktok: { ...platforms.tiktok, platform_post_id: '9876' } } },
  ]) {
    assertEquals(await readPost(post, () => Promise.resolve(response)), null);
  }
  assertEquals(await readPost(post, (url) => Promise.resolve(url.pathname.endsWith('/job')
    ? null : { platforms: { tiktok: { ...platforms.tiktok, platform_post_id: '999' } } })), null);
});

Deno.test('recovers an Instagram media ID only from a unique permalink on the linked profile', async () => {
  const lookup = { ...post, platform: 'instagram', postUrl: 'https://instagram.com/reel/Exact_12/?igsh=test' };
  const match = { id: '123', permalink: 'https://www.instagram.com/p/Exact_12/' };
  const other = { id: '456', permalink: 'https://www.instagram.com/p/exact_12/' };
  for (const media of [[other, match], [other], [match, match]]) {
    const metrics = await readPost(lookup, (url) => {
      if (url.pathname.endsWith('/job')) return Promise.resolve(null);
      if (url.pathname === '/api/uploadposts/media') {
        assertEquals(url.searchParams.get('user'), 'owner');
        return Promise.resolve({ media });
      }
      assertEquals(media, [other, match]);
      assertEquals(url.searchParams.get('platform_post_id'), '123');
      return Promise.resolve({ platforms: { instagram: { platform_post_id: '123', post_metrics: { views: 9 } } } });
    });
    assertEquals(metrics?.views, media.includes(other) && media.includes(match) ? 9 : undefined);
  }
});

Deno.test('classifies unavailable posts without exposing provider messages', async () => {
  const log: string[] = [];
  const metrics = await readPost(post, () => Promise.resolve({
    platforms: { tiktok: { post_metrics_error: 'TikTok video not found (ID: 76543).' } },
  }), (message) => log.push(message));
  assertEquals(metrics, null);
  assertEquals(log, ['post inaccessible, retry: post inaccessible']);
});

Deno.test('an expired Instagram media ID can be refreshed only for the same post and profile', async () => {
  const postUrl = 'https://www.instagram.com/reel/ABcd12/';
  const lookup = { ...post, platform: 'instagram', postUrl };
  const metrics = await readPost(lookup, (url) => {
    if (url.pathname.endsWith('/job')) {
      return Promise.resolve({ platforms: { instagram: { platform_post_id: '123', post_url: postUrl, post_metrics_error: 'Permission denied' } } });
    }
    assertEquals(url.searchParams.get('user'), 'owner');
    if (url.pathname.endsWith('/media')) {
      return Promise.resolve({ media: [{ id: '456', permalink: postUrl }, { id: '789', permalink: 'https://www.instagram.com/reel/Other/' }] });
    }
    assertEquals(url.searchParams.get('platform_post_id'), '456');
    return Promise.resolve({ platforms: { instagram: { platform_post_id: '456', post_metrics: { views: 12, facebook_views: 500 } } } });
  });
  assertEquals(metrics?.views, 12);
});
