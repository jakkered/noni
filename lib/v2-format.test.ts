import { describe, expect, it } from 'vitest';

import { fmt, sales } from './v2-format';

describe('company totals', () => {
  it('keeps account counts separate from sales in cents', () => {
    expect(fmt(23)).toBe('23');
    expect(sales(10200)).toBe('$102');
  });
});
