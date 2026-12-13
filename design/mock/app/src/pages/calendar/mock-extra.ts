import { DAY_BLOCKS, type DayBlock } from '../day/mock-extra'
import { SESSION_WORD, type SessionItem } from './model'
/* Mock numbers of the week planner (calendar/WeekPlanner.tsx). Gregorian only: no second calendar. */

/** The hours the planner offers: 6 am to 9 pm, one slot an hour (the day timeline starts at 6:15). */
export const FIRST_HOUR = 6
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

/* ---------- what already sits in the week: the day's blocks and the sessions ---------- */

const at = (h: number, m = 0) => h * 60 + m
/** Where a session of each kind sits in a day with no timeline of its own (the mock has times only for today). */
const SESSION_START = { focus: at(9), breath: at(7, 30), meditate: at(20) } as const
const SESSION_ICON = { focus: 'timer', breath: 'drop', meditate: 'seated' } as const

/** The timed items of one day. Today: the same blocks as the day timeline (DAY_BLOCKS). Any other day: its sessions. */
export function fixedItems(iso: string, todayIso: string, sessions: SessionItem[]): DayBlock[] {
  if (iso === todayIso) return DAY_BLOCKS
  return sessions.map((s) => ({
    id: s.id, kind: 'session' as const, title: `${SESSION_WORD[s.kind]} ${s.minutes} د`,
    start: SESSION_START[s.kind], dur: s.minutes, icon: SESSION_ICON[s.kind],
  }))
}
