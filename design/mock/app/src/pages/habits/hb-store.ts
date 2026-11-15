/* The habits group's own live state, on top of src/data/store.ts: each habit's indicator and extra
   fields (reminders, dates). Not persisted (like the shared store). Ticks, skips and slips stay in the
   shared store, so a habit ticked here is ticked on the home page too.
   (features round) The habit LIST (created and edited habits) moved to src/data/habits.ts, so the goal
   page, the quick log and home read the same list; `edits` and `created` below are read from there. */
import { useSyncExternalStore } from 'react'
import { TODAY, type Habit, type HabitToday } from '@/data/mock'
import { actions } from '@/data/store'
import { allHabits as liveAll, findHabit as liveFind, getHabits, habitActions, useHabits, type HabitsState } from '@/data/habits'
import { HABIT_EXTRA, liveFigures, type HabitExtra, type Reminder } from './mock-extra'

export type Measure = 'completion' | 'total' | 'avg_7d' | 'avg_30d' | 'strength'
export type IndPeriod = 'day' | 'week' | 'month' | 'cycle' | 'all'
export type Display = 'ring' | 'bar' | 'number' | 'sparkline'
export interface IndicatorConfig { measure: Measure; period: IndPeriod; target: number | null; display: Display }

interface LocalState {
  extraEdits: Record<string, Partial<HabitExtra>>
  indicators: Record<string, IndicatorConfig>
}
/** The group's view: its own fields plus the shared list's `edits` and `created` (data/habits.ts). */
interface HbState extends LocalState {
  /** edited fields of a habit from mock.ts, by code (data/habits.ts) */
  edits: Record<string, Partial<Habit>>
  /** habits created in the editor, newest last (data/habits.ts) */
  created: Habit[]
  /** the shared list's state, for its selectors */
  live: HabitsState
}

let local: LocalState = { extraEdits: {}, indicators: {} }
const listeners = new Set<() => void>()
const set = (patch: Partial<LocalState>) => {
  local = { ...local, ...patch }
  listeners.forEach((l) => l())
}
// one combined object per (local, shared) pair, so `useHb((s) => s)` stays stable between changes
let view: HbState = { ...local, edits: {}, created: [], live: getHabits() }
function current(): HbState {
  const live = getHabits()
  if (view.live !== live || view.extraEdits !== local.extraEdits || view.indicators !== local.indicators) {
    view = { ...local, edits: live.edits, created: live.created, live }
  }
  return view
}

export function useHb<T>(select: (s: HbState) => T): T {
  useHabits((s) => s) // re-render when the shared list changes
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => select(current()),
    () => select(current()),
  )
}

/** Every habit as it is now: mock.ts with the edits, then the created ones, then the archived. */
export function allHabits(s: HbState = current()): Habit[] {
  return liveAll(s.live)
}
export function findHabit(code: string, s: HbState = current()): Habit | undefined {
  return allHabits(s).find((h) => h.code === code)
}
export function extraOf(code: string, s: HbState = current()): HabitExtra {
  const base = HABIT_EXTRA[code] ?? { short: '', reminders: [], startIso: TODAY.iso, endIso: null, total: 0, adherence: null, last8: [] }
  // (Task 5) total, adherence and the last 8 days follow the live log: a back-filled day changes them
  // together with the streak and the rates (they were computed once at load)
  const h = liveFind(code, s.live)
  const live = h && HABIT_EXTRA[code] ? liveFigures(h, s.live) : {}
  return { ...base, ...live, ...s.extraEdits[code] }
}
export function indicatorOf(h: Habit, s: HbState = current()): { config: IndicatorConfig; stored: boolean } {
  const c = s.indicators[h.code]
  return c ? { config: c, stored: true } : { config: { measure: 'completion', period: h.period, target: null, display: 'ring' }, stored: false }
}
export const isCreated = (code: string) => getHabits().created.some((h) => h.code === code)

const EMPTY_TODAY: HabitToday = { state: 'due', value: 0 }
/** Today's state of a habit; a habit created in the editor starts due with nothing logged. */
export function todayOf(today: Record<string, HabitToday>, code: string): HabitToday {
  return today[code] ?? EMPTY_TODAY
}

export const hbActions = {
  saveHabit(h: Habit, extra: Partial<HabitExtra>, isNew: boolean) {
    set({ extraEdits: { ...local.extraEdits, [h.code]: isNew ? extra : { ...local.extraEdits[h.code], ...extra } } })
    habitActions.saveHabit(h, isNew)
  },
  saveIndicator(code: string, config: IndicatorConfig, reminders: Reminder[]) {
    set({ indicators: { ...local.indicators, [code]: config }, extraEdits: { ...local.extraEdits, [code]: { ...local.extraEdits[code], reminders } } })
  },
  resetIndicator(code: string) {
    const next = { ...local.indicators }
    delete next[code]
    set({ indicators: next })
  },

  /* ---- logging: the shared actions (they take the habit, so a created one follows the same rules,
     and an untick restores what the row held before the tick) ---- */
  tick: (code: string) => actions.tickHabit(code, findHabit(code)),
  untick: (code: string) => actions.untickHabit(code, findHabit(code)),
  step: (code: string) => actions.addStep(code, findHabit(code)),
  skip: (code: string) => actions.skipHabit(code, findHabit(code)),
  unskip: (code: string) => actions.unskipHabit(code),
  slip: (code: string) => actions.slipHabit(code, findHabit(code)),
  /** «إجازة»: today does not count, and the streak is kept. */
  vacation: (code: string) => actions.vacationHabit(code, findHabit(code)),
}
