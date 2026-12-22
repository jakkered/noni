import { describe, it } from 'jsr:@std/testing@1/bdd';
import { expect } from 'jsr:@std/expect@1';
import { parseInstagramCaption, readInstagramCaption } from './instagramCaption.ts';
import { REASON_QUOTA, REASON_SCRAPER_DOWN, reasonFor } from './ai/reference.ts';

const page = (caption: string) => `<meta property="og:url" content="https://www.instagram.com/reel/ABC123/" />
  <meta property="og:title" content="Someone on Instagram: &quot;${caption}&quot;" />`;

describe('Instagram references', () => {
  it('distinguishes a monthly limit from an outage or a different 403', () => {
    expect(reasonFor(new Error('Apify apify~instagram-scraper 403: {"error":{"message":"Monthly usage hard limit exceeded"}}'))).toBe(REASON_QUOTA);
    expect(reasonFor(new Error('Apify apify~instagram-scraper 403: forbidden'))).toBe(REASON_SCRAPER_DOWN);
    expect(reasonFor(new Error('Apify apify~instagram-scraper 503: unavailable'))).toBe(REASON_SCRAPER_DOWN);
  });
  it('fetches only a canonical public post and strips share tracking and author attribution', async () => {
    const caption = await readInstagramCaption('https://instagram.com/reel/ABC123/?igsh=tracking', async (url, opts) => {
      expect(url).toBe('https://www.instagram.com/reel/ABC123/');
      expect(opts?.redirect).toBe('error');
      return new Response(page('After the game&#x2026;\nwhat&#39;s next?'), { headers: { 'content-type': 'text/html' } });
    });
    expect(caption).toBe("After the game…\nwhat's next?");
  });
  it('rejects mismatched posts, hashtag-only pages, private pages and unrelated domains', async () => {
    expect(parseInstagramCaption(page('A real topic'), 'Different')).toBeNull();
    expect(parseInstagramCaption(page('#topic #tag #tag2'), 'ABC123')).toBeNull();
    expect(parseInstagramCaption('<title>Log in</title>', 'ABC123')).toBeNull();
    let fetched = false;
    expect(await readInstagramCaption('https://instagram.com.example.com/p/ABC123', async () => { fetched = true; return new Response(); })).toBeNull();
    expect(fetched).toBe(false);
  });
});
