// The address check of the sign-in page (web/src/pages/login/index.tsx). It only looks for the shape
// `x@y.z` with no space and no second `@`: the email service decides whether the address is real.
import { describe, expect, it } from 'vitest';

import { EMAIL } from '../../src/pages/login/index';

describe('the sign-in address shape', () => {
  it.each(['a@b.c', 'name@example.com', 'first.last+tag@mail.example.co', 'a@.b.c', 'a@b..c', 'a@...', 'a@..b', 'a@x.y.z', 'a@b.c.'])(
    'accepts %s',
    (address) => {
      expect(EMAIL.test(address)).toBe(true);
    },
  );

  it.each(['', 'a', 'a@', '@b.c', 'a@b', 'a@b.', 'a@.b', 'a@..', 'a@.', 'a@.b.', 'a b@c.d', 'a@b@c.d', 'a@b.c d', 'a@b.c\n', ' a@b.c'])(
    'refuses %j',
    (address) => {
      expect(EMAIL.test(address)).toBe(false);
    },
  );

  it('answers at once for a very long address made of dots that ends badly', () => {
    for (const tail of [' ', '@']) {
      const started = performance.now();
      expect(EMAIL.test(`a@${'.'.repeat(100_000)}${tail}`)).toBe(false);
      expect(performance.now() - started).toBeLessThan(250);
    }
  });
});
