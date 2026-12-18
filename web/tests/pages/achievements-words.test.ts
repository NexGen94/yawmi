// The Arabic of «إنجازاتي»: the adjective agrees with the count (V2-P9 review).
import { describe, expect, it } from 'vitest';

import type { HabitAchievements } from '../../src/pages/habits/achievements/data';
import { milestoneName, streakWord } from '../../src/pages/habits/achievements/data';

const row = (streak: number, unit: 'day' | 'week' = 'day'): HabitAchievements =>
  ({ code: 'read', title_ar: 'القراءة', unit, active: true, streak, best: streak, grace_used: [], grace_left: 2, earned: [], upcoming: null }) as HabitAchievements;

describe('the words of «إنجازاتي»', () => {
  it('names the milestones with the adjective each count takes', () => {
    expect(milestoneName('week', 'day')).toBe('7 أيام متصلة');
    expect(milestoneName('month', 'day')).toBe('30 يوماً متصلاً');
    expect(milestoneName('hundred', 'day')).toBe('100 يوم متصل');
    expect(milestoneName('week', 'week')).toBe('4 أسابيع متصلة');
    expect(milestoneName('month', 'week')).toBe('12 أسبوعاً متصلاً');
    expect(milestoneName('hundred', 'week')).toBe('26 أسبوعاً متصلاً');
  });

  it('says the streak with the adjective each count takes', () => {
    expect(streakWord(row(1))).toBe('يوم متصل');
    expect(streakWord(row(2))).toBe('يومان متصلان');
    expect(streakWord(row(5))).toBe('5 أيام متصلة');
    expect(streakWord(row(12))).toBe('12 يوماً متصلاً');
    expect(streakWord(row(100))).toBe('100 يوم متصل');
    expect(streakWord(row(103))).toBe('103 أيام متصلة');
    expect(streakWord(row(111))).toBe('111 يوماً متصلاً');
    expect(streakWord(row(3, 'week'))).toBe('3 أسابيع متصلة');
    expect(streakWord(row(0))).toBe('لا سلسلة جارية');
  });
});
