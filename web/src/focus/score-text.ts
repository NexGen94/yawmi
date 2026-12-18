// The focus score in words. Apart from focus/today.ts, which the first load reads for the day's minutes and score,
// because only the lazy home cards and the focus page say it (the first-load budget, tests/first-load-split.test.ts).

import { fmt } from '../lib/format';

/** Said when there is no target to measure the minutes against. */
export const NO_TARGET = 'لا هدف يومي للتركيز بعد';

/** «45 من 90 دقيقة · للوعي الذاتي»: what a score stands for. It is an estimate, not a grade. */
export function scoreDetail(minutes: number, target: number): string {
  return `${fmt.num(minutes)} من ${fmt.count(target, 'minute')} · للوعي الذاتي`;
}

/** «50 · 45 من 90 دقيقة · للوعي الذاتي». */
export function scoreLine(score: number, minutes: number, target: number): string {
  return `${fmt.num(score)} · ${scoreDetail(minutes, target)}`;
}
