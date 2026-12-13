/* Mock numbers of the week planner (calendar/WeekPlanner.tsx). Gregorian only: no second calendar. */

/** The hours the planner offers: 7 am to 9 pm, one slot an hour. */
export const FIRST_HOUR = 7
export const LAST_HOUR = 21
export const HOURS = Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => FIRST_HOUR + i)
/** A task with no estimate takes this many minutes. */
export const DEFAULT_EST = 30
/** A block never spans more than this many hour slots. */
export const MAX_SPAN = 3
/** The side list shows this many tasks before «عرض المزيد». */
export const LIST_LIMIT = 8

/** 7 → «7 ص»؛ 13 → «1 م»؛ 12 → «12 م». */
export function hourLabel(h: number): string {
  const x = h % 12 === 0 ? 12 : h % 12
  return `${x} ${h < 12 ? 'ص' : 'م'}`
}
