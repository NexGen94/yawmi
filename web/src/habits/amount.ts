import { fmt, type Noun } from '../lib/format';
import type { HabitUnit } from './types';

const NOUN: Record<HabitUnit, Noun> = { min: 'minute', hour: 'hour', session: 'session', '': 'time' };

/** A quantity in the habit's unit: «3 مرات», «25 دقيقة», «جلستان». `after` is for a quantity that
 *  follows «من»: the dual takes its oblique form («0 من جلستين»). One keeps its numeral, because
 *  «جلسة» alone would read as a label; two is the dual alone, never «2 جلستان». */
export function amount(n: number, unit: HabitUnit, position: 'plain' | 'after' = 'plain'): string {
  const text = position === 'after' ? fmt.countAfter(n, NOUN[unit]) : fmt.count(n, NOUN[unit]);
  return n === 1 ? `${fmt.num(n)} ${text}` : text;
}

type Period = 'day' | 'week' | 'month';
const PERIOD_NOUN: Record<Period, Noun> = { day: 'day', week: 'week', month: 'month' };

/** A count of periods: «3 أيام»، «أسبوعان»، «5 أشهر»، «11 أسبوعاً». One keeps its numeral. */
export function periodsText(n: number, period: Period, position: 'plain' | 'after' = 'plain'): string {
  const word = PERIOD_NOUN[period];
  const text = position === 'after' ? fmt.countAfter(n, word) : fmt.count(n, word);
  return n === 1 ? `${fmt.num(n)} ${text}` : text;
}

/** «3 من 8 أسابيع · بقي 40 يوماً»: a challenge counts periods of the habit, and the days left in days. */
export function challengeText(
  challenge: { achieved: number; total: number; remaining_days: number },
  period: Period,
): string {
  return `${fmt.num(challenge.achieved)} من ${periodsText(challenge.total, period, 'after')} · بقي ${periodsText(challenge.remaining_days, 'day')}`;
}

/** Where a period progress is placed in a sentence: 25 من 45 دقيقة اليوم. */
export const PERIOD_WORD = { day: 'اليوم', week: 'هذا الأسبوع', month: 'هذا الشهر' } as const;

/** What «late» is called for a habit (W8 round D: no habit and no pace is called «متأخر»): a daily one
 *  is «قيد الاستحقاق», a weekly or monthly one is «خلف الوتيرة» against the pace of its period
 *  (design 9.1: «onTrack = false»). The keys (`'late'`, `?status=late`) keep their names. */
export function lateWord(period: keyof typeof PERIOD_WORD): string {
  return { day: 'قيد الاستحقاق', week: 'خلف الوتيرة', month: 'خلف الوتيرة' }[period];
}
