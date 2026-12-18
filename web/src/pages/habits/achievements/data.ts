// «إنجازاتي» (V2-P9): the server's kept streaks, grace days and milestones, and their words. Every surface
// that shows a milestone reads it through `POST /v1/achievements/keep`, so a milestone it shows is kept by the
// server and never taken back (the walk keeps what was reached before today; a read twice keeps nothing twice).

import type { components } from '../../../api/schema';
import { api } from '../../../api/client';
import { unwrap } from '../../../api/unwrap';
import { fromOrdinal, toOrdinal } from '../../../domain/days';
import { WEEKDAYS } from '../../../habits/days';
import { fmt } from '../../../lib/format';

export type AchievementsOut = components['schemas']['AchievementsOut'];
export type HabitAchievements = components['schemas']['HabitAchievementsOut'];
export type Milestone = components['schemas']['AchievementOut'];
export type Upcoming = components['schemas']['UpcomingOut'];
export type Celebration = components['schemas']['CelebrationOut'];
export type MilestoneKind = Milestone['kind'];
type Unit = HabitAchievements['unit'];

export const achievementsKey = 'achievements';

/** Keeps the milestones due and reads «إنجازاتي». */
export async function loadAchievements(signal: AbortSignal): Promise<AchievementsOut> {
  return api.POST('/v1/achievements/keep', { signal }).then(unwrap);
}

export const EMPTY_TEXT = 'لا معالم بعد. أول معلم عند 7 أيام متصلة في أي عادة.';

/** The empty text in the units of the habits held: 7 days for a daily habit, 4 weeks for a weekly one,
 *  both when both are held (DESIGN-designer.md:129: not «7 أيام» for every habit). */
export function emptyText(out: AchievementsOut): string {
  const units = new Set(out.habits.map((h) => (h.unit === 'week' ? 'week' : 'day')));
  if (units.size === 2) return 'لا معالم بعد. أول معلم عند 7 أيام متصلة لعادة يومية، أو 4 أسابيع متصلة لعادة أسبوعية.';
  if (units.has('week')) return 'لا معالم بعد. أول معلم عند 4 أسابيع متصلة في أي عادة.';
  return EMPTY_TEXT;
}

const STEP: Record<Exclude<MilestoneKind, 'goal' | 'return'>, Record<Exclude<Unit, 'month'>, string>> = {
  week: { day: '7 أيام متصلة', week: '4 أسابيع متصلة' },
  month: { day: '30 يوماً متصلاً', week: '12 أسبوعاً متصلاً' },
  hundred: { day: '100 يوم متصل', week: '26 أسبوعاً متصلاً' },
};

/** The name of a milestone in the habit's own unit: «7 أيام متصلة», «4 أسابيع متصلة», «عودة بعد انقطاع». */
export function milestoneName(kind: MilestoneKind, unit: Unit): string {
  if (kind === 'goal') return 'هدف مكتمل';
  if (kind === 'return') return 'عودة بعد انقطاع';
  return STEP[kind][unit === 'week' ? 'week' : 'day'];
}

/** «القادم: 30 يوماً متصلاً · 12 من 30». */
export function upcomingWord(next: Upcoming, unit: Unit): string {
  return `القادم: ${milestoneName(next.kind, unit)} · ${fmt.num(next.have)} من ${fmt.num(next.need)}`;
}

/** «متصل» as the count takes it, after a masculine noun (يوم، أسبوع، شهر): «يوم متصل»، «يومان
 *  متصلان»، «5 أيام متصلة»، «12 يوماً متصلاً»، «100 يوم متصل» (the same split as `fmt.count`). */
function joined(n: number): string {
  if (n === 1) return 'متصل';
  if (n === 2) return 'متصلان';
  const last2 = n % 100;
  if (last2 >= 3 && last2 <= 10) return 'متصلة';
  if (n >= 100 && last2 <= 2) return 'متصل';
  return 'متصلاً';
}

/** The streak in the habit's unit: «12 يوماً متصلاً», «3 أسابيع متصلة»; none yet is said plainly. */
export function streakWord(habit: HabitAchievements): string {
  if (habit.streak === 0) return 'لا سلسلة جارية';
  const noun = habit.unit === 'day' ? 'day' : habit.unit === 'week' ? 'week' : 'month';
  return `${fmt.count(habit.streak, noun)} ${joined(habit.streak)}`;
}

/** How many grace days a month the server gives, as the grace card says it: the words follow the number
 *  the server sends (`grace_per_month`), never a fixed «يومان». */
export function graceLabel(perMonth: number): string {
  if (perMonth <= 0) return 'بلا أيام سماح';
  if (perMonth === 1) return 'يوم واحد كل شهر';
  if (perMonth === 2) return 'يومان كل شهر';
  return `${fmt.count(perMonth, 'day')} كل شهر`;
}

/** The grace days of this month, for a daily habit, in the number the server gives: «يوما السماح هذا
 *  الشهر: لم يُستعمل أي منهما» for two, «يوم السماح هذا الشهر: لم يُستعمل» for one, nothing for none. */
export function graceWord(habit: HabitAchievements, perMonth = 2): string | null {
  if (habit.grace_left == null || perMonth <= 0) return null;
  const days = habit.grace_used.map((day) => fmt.dayShort(day)).join(' و');
  if (perMonth === 1) {
    if (habit.grace_used.length === 0) return 'يوم السماح هذا الشهر: لم يُستعمل';
    return `استُعمل يوم السماح هذا الشهر (${days})، ولم يبق شيء`;
  }
  if (habit.grace_used.length === 0) return perMonth === 2 ? 'يوما السماح هذا الشهر: لم يُستعمل أي منهما' : 'أيام السماح هذا الشهر: لم يُستعمل أي منها';
  if (habit.grace_used.length === 1 && perMonth === 2) return `استُعمل يوم سماح هذا الشهر (${days})، وبقي يوم واحد`;
  if (habit.grace_used.length >= perMonth) {
    return perMonth === 2 ? `استُعمل يوما السماح هذا الشهر (${days})، ولم يبق منهما شيء` : `استُعملت أيام السماح هذا الشهر (${days})، ولم يبق منها شيء`;
  }
  return `استُعمل من أيام السماح هذا الشهر (${days})، وبقي ${fmt.count(perMonth - habit.grace_used.length, 'day')}`;
}

/** The rest day in force: «يوم الراحة: الجمعة» or «بلا يوم راحة». */
export function restWord(weekday: number | null | undefined): string {
  if (weekday == null) return 'بلا يوم راحة';
  return `يوم الراحة: ${WEEKDAYS[weekday] ?? ''}`;
}

/** The celebration line, no exclamation mark and no address: «7 أيام متصلة في «القراءة»». */
export function celebrationWord(celebration: Celebration, unit: Unit): string {
  return `${milestoneName(celebration.kind, unit)} في «${celebration.title_ar}»`;
}

/** The key of an earned milestone: habit, kind and day. A «عودة» is earned once for each break, so the
 *  same habit can hold two of them; a key of habit and kind alone would fold them into one
 *  (DESIGN-designer.md:128). */
export function earnedKey(habit: Pick<HabitAchievements, 'code'>, milestone: Milestone): string {
  return `${habit.code}:${milestone.kind}:${milestone.earned_on}`;
}

/** Every earned milestone of every habit, newest first, with its habit. */
export function earnedList(out: AchievementsOut): { habit: HabitAchievements; milestone: Milestone }[] {
  return out.habits
    .flatMap((habit) => habit.earned.map((milestone) => ({ habit, milestone })))
    .sort((a, b) => b.milestone.earned_on.localeCompare(a.milestone.earned_on) || a.habit.code.localeCompare(b.habit.code));
}

/** The streak milestones of each unit and the count each takes (the server's DAY_STEPS and WEEK_STEPS);
 *  a monthly habit has none. */
const STEPS: Record<Unit, readonly (readonly [Exclude<MilestoneKind, 'goal' | 'return'>, number])[]> = {
  day: [
    ['week', 7],
    ['month', 30],
    ['hundred', 100],
  ],
  week: [
    ['week', 4],
    ['month', 12],
    ['hundred', 26],
  ],
  month: [],
};

export interface NotYet {
  habit: HabitAchievements;
  kind: Exclude<MilestoneKind, 'goal' | 'return'>;
  /** How much of the habit's unit is left to it from the streak now. */
  left: number;
  /** «بقي 18 يوماً», «بقي أسبوع واحد». */
  leftWord: string;
}

/** «لم يحن بعد»: each streak milestone a habit in force has not reached, with what is left in its own
 *  unit, nearest first (REWARDS §4: said quietly, no question marks). A habit's next milestone (`upcoming`) is said
 *  in «القادم» with its progress, so it is not listed here as well. */
export function notYetList(out: AchievementsOut): NotYet[] {
  return out.habits
    .filter((h) => h.active)
    .flatMap((habit) => {
      const got = new Set<string>(habit.earned.map((m) => m.kind));
      if (habit.upcoming) got.add(habit.upcoming.kind);
      const noun = habit.unit === 'week' ? 'week' : 'day';
      return STEPS[habit.unit]
        .filter(([kind]) => !got.has(kind))
        .map(([kind, need]) => {
          const left = Math.max(need - habit.streak, 1);
          const leftWord = left === 1 ? `بقي ${fmt.count(1, noun)} واحد` : `بقي ${fmt.count(left, noun)}`;
          return { habit, kind, left, leftWord };
        });
    })
    .sort((a, b) => a.left - b.left || a.habit.code.localeCompare(b.habit.code));
}

/** The grace use to say once (REWARDS §4): the newest grace day of the last two days that is not in `seen`,
 *  as «استُعمل يوم سماح لـ«القراءة»، والسلسلة محفوظة». An older use is not news. */
export function graceNoticeOf(out: AchievementsOut, seen: readonly string[]): { key: string; message: string } | null {
  const from = fromOrdinal(toOrdinal(out.today) - 2);
  const fresh = out.habits
    .flatMap((habit) => habit.grace_used.filter((day) => day >= from).map((day) => ({ habit, day, key: `${habit.code}:${day}` })))
    .filter((use) => !seen.includes(use.key))
    .sort((a, b) => b.day.localeCompare(a.day) || a.habit.code.localeCompare(b.habit.code));
  const use = fresh[0];
  return use === undefined ? null : { key: use.key, message: `استُعمل يوم سماح لـ«${use.habit.title_ar}»، والسلسلة محفوظة` };
}

/** Every grace use of the last two days, for marking them seen together. */
export function graceKeysOf(out: AchievementsOut): string[] {
  const from = fromOrdinal(toOrdinal(out.today) - 2);
  return out.habits.flatMap((habit) => habit.grace_used.filter((day) => day >= from).map((day) => `${habit.code}:${day}`));
}
