// «إنجازاتي» (V2-P9): the server's kept streaks, grace days and milestones, and their words. Every surface
// that shows a milestone reads it through `POST /v1/achievements/keep`, so a milestone it shows is kept by the
// server and never taken back (the walk keeps what was reached before today; a read twice keeps nothing twice).

import type { components } from '../../../api/schema';
import { api } from '../../../api/client';
import { unwrap } from '../../../api/unwrap';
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

/** The grace days of this month, for a daily habit: «يوما السماح هذا الشهر: لم يُستعمل أي منهما». */
export function graceWord(habit: HabitAchievements): string | null {
  if (habit.grace_left == null) return null;
  if (habit.grace_used.length === 0) return 'يوما السماح هذا الشهر: لم يُستعمل أي منهما';
  const days = habit.grace_used.map((day) => fmt.dayShort(day)).join(' و');
  if (habit.grace_used.length === 1) return `استُعمل يوم سماح هذا الشهر (${days})، وبقي يوم واحد`;
  return `استُعمل يوما السماح هذا الشهر (${days})، ولم يبق منهما شيء`;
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

/** Every earned milestone of every habit, newest first, with its habit. */
export function earnedList(out: AchievementsOut): { habit: HabitAchievements; milestone: Milestone }[] {
  return out.habits
    .flatMap((habit) => habit.earned.map((milestone) => ({ habit, milestone })))
    .sort((a, b) => b.milestone.earned_on.localeCompare(a.milestone.earned_on) || a.habit.code.localeCompare(b.habit.code));
}
