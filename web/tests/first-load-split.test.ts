import { describe, expect, it } from 'vitest';

import * as patterns from '../src/breath/patterns';
import * as styles from '../src/breath/styles';
import * as cycle from '../src/goals/cycle';
import { fmt } from '../src/lib/format';
import * as horizons from '../src/goals/horizons';
import * as enable from '../src/push/enable';
import * as push from '../src/push/subscribe';
import * as dueWord from '../src/tasks/due-word';
import * as words from '../src/tasks/words';

// The first load imports a small module where a page imports the whole one (tests/chunks.test.ts). The
// whole one re-exports the small one, so the home page and the page say a thing with the same code.
describe('the small modules of the first load', () => {
  it('are what the whole modules export, not copies', () => {
    expect(horizons.cycleWords).toBe(cycle.cycleWords);
    expect(horizons.cyclePosition).toBe(cycle.cyclePosition);
    expect(horizons.cycleDayText).toBe(cycle.cycleDayText);
    expect(words.dueWord).toBe(dueWord.dueWord);
    expect(words.fullDay).toBe(dueWord.fullDay);
    expect(words.shortDay).toBe(dueWord.shortDay);
    expect(patterns.PATTERNS).toBe(styles.PATTERNS);
    expect(patterns.isNamedStyle).toBe(styles.isNamedStyle);
    expect(patterns.isPatternCode).toBe(styles.isPatternCode);
  });

  it('keep the push subscription flow apart from what the home page and the session use', () => {
    expect(Object.keys(push).sort()).toEqual(['dropPushHere', 'pushTimeouts', 'setBadge']);
    expect(typeof enable.enablePush).toBe('function');
  });

  it('say the due day and the cycle as before', () => {
    expect(dueWord.dueWord('2026-11-11', '2026-11-10').text).toBe('غداً');
    expect(dueWord.dueWord(null, '2026-11-10')).toEqual({ text: 'بلا موعد', full: null });
    expect(cycle.cycleWords(2, null, '2026-11-10', undefined)).toBe(`الدورة ${fmt.num(2)}`);
    expect(cycle.cycleWords(2, 9, '2026-11-10', undefined)).toBe(`الدورة ${fmt.num(2)} · اليوم ${fmt.num(9)}`);
    expect(styles.isNamedStyle('calm')).toBe(true);
    expect(styles.isNamedStyle('hold_test')).toBe(false);
  });
});
