import { describe, expect, it } from 'vitest';

import { buildDomainCards } from '../../src/goals/domains';
import { isOutcomeRef } from '../../src/goals/target';

describe('buildDomainCards: the cards come from the user\'s own big goals', () => {
  it('has no card for an account with no big goal', () => {
    expect(buildDomainCards([])).toEqual([]);
  });

  it('makes one card per big goal, named as the user named it, in the order they were sent', () => {
    const cards = buildDomainCards([
      { code: 'G-0a1b2c3d', title: 'تعلّم الطبخ', completion: 0.5 },
      { code: 'G-4e5f6a7b', title: 'ادّخار للسفر', completion: null },
      { code: 'G-8c9d0e1f', title: 'لياقة الصباح', completion: 1 },
    ]);
    expect(cards).toEqual([
      { key: 'G-0a1b2c3d', title: 'تعلّم الطبخ', completion: 0.5 },
      { key: 'G-4e5f6a7b', title: 'ادّخار للسفر', completion: null },
      { key: 'G-8c9d0e1f', title: 'لياقة الصباح', completion: 1 },
    ]);
  });

  it('assumes no fixed domain: any goal, whatever its code, is a card of its own', () => {
    const codes = ['G-00000003', 'G-0000000b', 'G-00000001', 'anything'];
    expect(buildDomainCards(codes.map((code) => ({ code, title: `هدف ${code}`, completion: 0.1 }))).map((c) => c.key)).toEqual(codes);
  });

  it('keeps the first of two goals that share a code, and trims a title', () => {
    const cards = buildDomainCards([
      { code: 'G-1', title: '  أول  ', completion: 0.2 },
      { code: 'G-1', title: 'مكرر', completion: 0.9 },
    ]);
    expect(cards).toEqual([{ key: 'G-1', title: 'أول', completion: 0.2 }]);
  });

  it('falls back to the code for a goal with a blank title, so the card is never nameless', () => {
    expect(buildDomainCards([{ code: 'G-2', title: '   ', completion: null }])[0]?.title).toBe('G-2');
  });

  it('turns a completion that is not a finite number into none', () => {
    const cards = buildDomainCards([
      { code: 'G-3', title: 'أ', completion: Number.NaN },
      { code: 'G-4', title: 'ب', completion: Number.POSITIVE_INFINITY },
    ]);
    expect(cards.map((c) => c.completion)).toEqual([null, null]);
  });
});

describe('isOutcomeRef', () => {
  it('accepts only G-<8 lowercase hex> codes', () => {
    expect(isOutcomeRef('G-a1b2c3d4')).toBe(true);
    expect(isOutcomeRef('G-0000ffff')).toBe(true);
    expect(isOutcomeRef('G-00000001')).toBe(true);
    expect(isOutcomeRef('O1')).toBe(false);
    expect(isOutcomeRef('O12')).toBe(false);
    expect(isOutcomeRef('O0')).toBe(false);
    expect(isOutcomeRef('G99')).toBe(false);
    expect(isOutcomeRef('G-A1B2C3D4')).toBe(false);
    expect(isOutcomeRef('G-a1b2c3d')).toBe(false);
  });
});
