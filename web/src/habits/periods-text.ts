// A count of periods in words, and a challenge's progress in them. Apart from habits/amount.ts, which the first load
// reads for an amount and a period's word, because only lazy pages say them (the first-load budget,
// tests/first-load-split.test.ts).

import { fmt, type Noun } from '../lib/format';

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
