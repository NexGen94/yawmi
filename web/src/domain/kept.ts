// The kept streak of a daily habit (V2-P9): the weekly rest day with an effective date, two grace
// days a month and the milestones. A line-by-line port of api/yawmi/domain/kept.py, which is the
// authority; the shared vectors (kept_streak.json) prove the two agree.
//
// One forward walk over the scheduled days from startDay to min(today, endDay):
// - a counted day (a build habit's target reached; an abstain habit's day without a slip, settled
//   the day after) adds to the streak; the streak's first 7, 30 and 100 are milestones, and so is
//   every counted day after 7 or more lapses in a row («عودة», one for each break, build habits only);
// - a neutral day neither adds nor breaks: skip or vacation without progress, the rest day in force
//   that day (build habits only), and today unless a slip is logged;
// - a lapse: the first two of a calendar month are grace days, the third starts a new streak.
// The rest day is a list of changes, each in force from its day, so a past day never changes; before
// the first change (or with none) the rest day is Friday. `weekday` uses the mask numbering
// (0 = Sunday ... 6 = Saturday) and `null` means no rest day.

import { fromOrdinal, monthIndexOf, toOrdinal, weekdayOf } from './days';
import { aggregate, geq, isSkipped, type DayTotal } from './habits';
import { isScheduledOrd, scheduleOf } from './periods';
import type { Day, HabitLog, HabitSpec } from './types';

export const GRACE_PER_MONTH = 2;
export const DEFAULT_REST_WEEKDAY = 5;
export const RETURN_GAP = 7;
export const DAY_STEPS: readonly (readonly [number, MilestoneKind])[] = [
  [7, 'week'],
  [30, 'month'],
  [100, 'hundred'],
];

export type MilestoneKind = 'week' | 'month' | 'hundred' | 'goal' | 'return';

export interface RestChange {
  weekday: number | null;
  from: Day;
}

export interface Milestone {
  kind: MilestoneKind;
  day: Day;
  /** The threshold (7, 30, 100); for «عودة» the lapses before it. */
  n: number;
}

export interface KeptStreak {
  streak: number;
  best: number;
  /** The grace days used in today's month, oldest first. */
  graceUsed: Day[];
  graceLeft: number;
  milestones: Milestone[];
}

/** The changes sorted by effective date, after refusing a weekday outside the week or a repeated date. */
export function checkRest(changes: readonly RestChange[]): RestChange[] {
  const ordered = [...changes].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  for (const change of ordered) {
    if (change.weekday !== null && !(change.weekday >= 0 && change.weekday <= 6)) {
      throw new RangeError(`rest weekday outside the week: ${String(change.weekday)}`);
    }
  }
  for (let i = 1; i < ordered.length; i += 1) {
    const day = ordered[i]?.from;
    if (ordered[i - 1]?.from === day) throw new RangeError(`two rest changes on ${String(day)}`);
  }
  return ordered;
}

/** The rest weekday in force on `day`: the last change in force on or before it, else Friday. */
export function restWeekdayOn(changes: readonly RestChange[], day: Day): number | null {
  let weekday: number | null = DEFAULT_REST_WEEKDAY;
  for (const change of checkRest(changes)) {
    if (change.from > day) break;
    weekday = change.weekday;
  }
  return weekday;
}

type Verdict = 'count' | 'neutral' | 'lapse';

/** The rest day is for a build habit on an every-day schedule only: a weekdays schedule names its days. */
export function restApplies(spec: HabitSpec): boolean {
  return spec.polarity !== 'abstain' && spec.scheduleKind === 'every_day';
}

function judge(spec: HabitSpec, total: DayTotal | undefined, day: number, today: number, rest: number | null): Verdict {
  if (spec.polarity === 'abstain') {
    // every scheduled day is in the aggregate: kept with value 1, a slip, or neutral
    if (isSkipped(total)) return 'neutral';
    if ((total?.done ?? 0) > 0) return day < today ? 'count' : 'neutral';
    return 'lapse';
  }
  if (total !== undefined && geq(total.done, spec.targetPerPeriod)) return 'count';
  if (isSkipped(total) || day === today) return 'neutral';
  if (restApplies(spec) && rest === weekdayOf(day)) return 'neutral';
  return 'lapse';
}

class Walk {
  streak = 0;
  best = 0;
  private gap = 0;
  private readonly lapses = new Map<number, number>();
  private readonly grace = new Map<number, Day[]>();
  readonly milestones: Milestone[] = [];
  private readonly got = new Set<MilestoneKind>();

  constructor(private readonly abstain: boolean) {}

  count(day: number): void {
    // «عودة بعد انقطاع»: مع كل عودة بعد انقطاع، بعد يوم محسوب سبقها، لا عند أول بداية
    if (!this.abstain && this.best > 0 && this.gap >= RETURN_GAP) {
      this.milestones.push({ kind: 'return', day: fromOrdinal(day), n: this.gap });
    }
    this.gap = 0;
    this.streak += 1;
    this.best = Math.max(this.best, this.streak);
    for (const [n, kind] of DAY_STEPS) {
      if (this.streak === n && !this.got.has(kind)) {
        this.got.add(kind);
        this.milestones.push({ kind, day: fromOrdinal(day), n });
      }
    }
  }

  lapse(day: number): void {
    this.gap += 1;
    if (this.streak === 0) return; // no streak to rescue: the day is only missed, no grace day is spent
    const month = monthIndexOf(day);
    const seen = (this.lapses.get(month) ?? 0) + 1;
    this.lapses.set(month, seen);
    if (seen <= GRACE_PER_MONTH) this.grace.set(month, [...(this.grace.get(month) ?? []), fromOrdinal(day)]);
    else this.streak = 0;
  }

  result(today: number): KeptStreak {
    const month = monthIndexOf(today);
    return {
      streak: this.streak,
      best: this.best,
      graceUsed: this.grace.get(month) ?? [],
      graceLeft: Math.max(0, GRACE_PER_MONTH - (this.lapses.get(month) ?? 0)),
      milestones: this.milestones,
    };
  }
}

/** The kept streak of a daily habit on `today`, with the rest day and the two grace days. */
export function keptStreak(spec: HabitSpec, logs: readonly HabitLog[], today: Day, rest: readonly RestChange[]): KeptStreak {
  const s = scheduleOf(spec);
  if (spec.period !== 'day') throw new RangeError('the kept streak is for daily habits only');
  const changes = checkRest(rest);
  const now = toOrdinal(today);
  const days = aggregate(spec, s, logs, now);
  const last = Math.min(now, s.end);
  const walk = new Walk(spec.polarity === 'abstain');
  for (let day = s.start; day <= last; day += 1) {
    if (!isScheduledOrd(day, s)) continue;
    const verdict = judge(spec, days.get(day), day, now, restWeekdayOn(changes, fromOrdinal(day)));
    if (verdict === 'count') walk.count(day);
    else if (verdict === 'lapse') walk.lapse(day);
  }
  return walk.result(now);
}
