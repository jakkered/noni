import { describe, expect, it } from 'vitest';

import { combinedStatus, postLinks, viewCount } from './post-views';

describe('post views', () => {
  it('opens the exact post on each app, even when the saved account changes', () => {
    const tiktok = 'https://www.tiktok.com/@old/video/73837883378200123';
    const instagram = 'https://www.instagram.com/reel/ABC/';
    expect(postLinks({ postUrl: tiktok, postUrls: { instagram, tiktok } })).toEqual({ tiktok, instagram });
    expect(postLinks({ postUrl: instagram })).toEqual({ tiktok: null, instagram });
    expect(postLinks({ postUrl: 'https://example.com/instagram.com/x', postUrls: { tiktok: 'not published' } })).toEqual({ tiktok: null, instagram: null });
  });

  it('distinguishes a real zero, partial counts and missing measurements', () => {
    expect(viewCount(0, combinedStatus({ instagram: 'current' }))).toBe('0');
    expect(viewCount(0, combinedStatus({ tiktok: 'unavailable' }))).toBe('No data');
    expect(viewCount(1050, combinedStatus({ tiktok: 'current', instagram: 'unavailable' }))).toBe('Last 1,050');
    expect(viewCount(2, combinedStatus({ tiktok: 'stale' }))).toBe('Last 2');
  });
});
