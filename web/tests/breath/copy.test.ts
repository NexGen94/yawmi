import { describe, expect, it } from 'vitest';

import { PATTERN_CODES, PATTERN_COPY } from '../../src/breath/patterns';

// The two lines under the chosen style (D-157 note 4). The wording waits for the product owner's
// approval; what is fixed here is the shape: a «when» line and a «helps» line for every style.
describe('the copy of the styles', () => {
  it('every style has exactly a when line and a helps line', () => {
    for (const code of PATTERN_CODES) {
      const [when, helps] = PATTERN_COPY[code];
      expect(when.startsWith('متى: ')).toBe(true);
      expect(helps.startsWith('قد يساعد على: ')).toBe(true);
    }
    expect(Object.keys(PATTERN_COPY).sort()).toEqual([...PATTERN_CODES].sort());
  });

  it('makes no medical promise: no diagnosis, no cure, no treatment', () => {
    for (const code of PATTERN_CODES) {
      expect(PATTERN_COPY[code].join(' ')).not.toMatch(/علاج|يعالج|شفاء|تشخيص|أرق|قلق|اكتئاب/);
    }
  });
});
