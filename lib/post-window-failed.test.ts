import { describe, expect, it } from 'vitest';

import { didNotPost } from './post-window';

describe('didNotPost', () => {
  const a = { status: 'approved', post_url: null, publish_claimed_at: '2026-12-17T20:35:00Z', publish_attempts: 3 };
  it('is an approved post that ran out of tries', () => {
    expect(didNotPost(a)).toBe(true);
  });
  it('is not one that is waiting, going out now, live, or not approved', () => {
    expect(didNotPost({ ...a, publish_claimed_at: null })).toBe(false);
    expect(didNotPost({ ...a, publish_attempts: 1 })).toBe(false);
    expect(didNotPost({ ...a, post_url: 'https://x' })).toBe(false);
    expect(didNotPost({ ...a, status: 'posted' })).toBe(false);
  });
});
