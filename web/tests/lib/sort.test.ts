import { describe, expect, it } from 'vitest';

import { byCodeUnit } from '../../src/lib/sort';

describe('byCodeUnit', () => {
  it('orders strings by UTF-16 code unit, not by locale', () => {
    expect(['b', 'B', 'a', 'A', '10', '9'].sort(byCodeUnit)).toEqual(['10', '9', 'A', 'B', 'a', 'b']);
  });

  it('returns 0 for equal strings and a sign for the others', () => {
    expect(byCodeUnit('x', 'x')).toBe(0);
    expect(byCodeUnit('a', 'b')).toBeLessThan(0);
    expect(byCodeUnit('b', 'a')).toBeGreaterThan(0);
  });

  it('is deterministic for Arabic ids too', () => {
    expect(['ب', 'أ', 'ا'].sort(byCodeUnit)).toEqual(['ا', 'أ', 'ب'].sort(byCodeUnit));
  });
});
