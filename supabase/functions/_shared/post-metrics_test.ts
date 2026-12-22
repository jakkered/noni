import { assertEquals } from 'jsr:@std/assert@1';

import { extractMetrics } from './post-metrics.ts';

// The shape in Upload-Post's docs: platforms keyed by name, numbers under post_metrics.
const body = {
  success: true,
  platforms: {
    tiktok: { success: true, post_metrics: { views: 1500, likes: 40, comments: 3, shares: 2, reach: 900 } },
    instagram: { success: true, post_metrics: { views: '320', likes: 12, comments: 1, shares: 0, saves: 7, reach: 200 } },
  },
};

Deno.test('reads each platform its own numbers', () => {
  assertEquals(extractMetrics(body, 'tiktok'), { views: 1500, likes: 40, comments: 3, shares: 2, saves: null });
  assertEquals(extractMetrics(body, 'instagram'), { views: 320, likes: 12, comments: 1, shares: 0, saves: 7 });
});

Deno.test('never reads another platform into a post', () => {
  assertEquals(extractMetrics({ platforms: { instagram: body.platforms.instagram } }, 'tiktok'), null);
});

Deno.test('no view count is no reading, not zero', () => {
  assertEquals(extractMetrics({ platforms: { tiktok: { success: true, post_metrics: { likes: 4 } } } }, 'tiktok'), null);
  assertEquals(extractMetrics({ platforms: { tiktok: { success: true, post_metrics_error: 'TikTok video not found' } } }, 'tiktok'), null);
  assertEquals(extractMetrics({ platforms: { tiktok: { success: false, post_metrics: { views: 9 } } } }, 'tiktok'), null);
  assertEquals(extractMetrics({ success: false }, 'tiktok'), null);
});

Deno.test('keeps a real zero and never substitutes impressions', () => {
  assertEquals(extractMetrics({ platforms: { tiktok: { post_metrics: { views: 0 } } } }, 'tiktok')?.views, 0);
  assertEquals(extractMetrics({ platforms: { instagram: { post_metrics: { impressions: 55 } } } }, 'instagram'), null);
});

Deno.test('only valid per-post counters qualify, never profile or crossposted totals', () => {
  const ig = (post_metrics: unknown) => extractMetrics({ platforms: { instagram: { post_metrics } } }, 'instagram');
  for (const views of ['', false, [], -1, 3.4, '1e2', 'unknown']) assertEquals(ig({ views }), null);
  assertEquals(ig({ reach: 89, crossposted_views: 501, facebook_views: 400 }), null);
  assertEquals(ig({ views: 101, crossposted_views: 501, impressions: 203, saved_count: 2, shares_count: 3 }),
    { views: 101, likes: 0, comments: 0, shares: 3, saves: 2 });
  assertEquals(extractMetrics({ ...body, success: false }, 'instagram'), null);
  assertEquals(extractMetrics(body, null), null);
  assertEquals(extractMetrics({ platforms: { tiktok: { post_metrics: { view_count: '136' } } } }, 'tiktok')?.views, 136);
});
