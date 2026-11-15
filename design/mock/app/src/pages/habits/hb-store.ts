/* The habits group's own live state, on top of src/data/store.ts: habits created or edited in the
   editor, and each habit's indicator. Not persisted (like the shared store). Ticks, skips and slips
   stay in the shared store, so a habit ticked here is ticked on the home page too. */
import { useSyncExternalStore } from 'react'
import { ARCHIVED_HABITS, HABITS, type Habit, type HabitToday } from '@/data/mock'
import { actions } from '@/data/store'
import { HABIT_EXTRA, type HabitExtra, type Reminder } from './mock-extra'

export type Measure = 'completion' | 'total' | 'avg_7d' | 'avg_30d' | 'strength'
export type IndPeriod = 'day' | 'week' | 'month' | 'cycle' | 'all'
export type Display = 'ring' | 'bar' | 'number' | 'sparkline'
export interface IndicatorConfig { measure: Measure; period: IndPeriod; target: number | null; display: Display }

interface HbState {
  /** edited fields of a habit from mock.ts, by code */
  edits: Record<string, Partial<Habit>>
  extraEdits: Record<string, Partial<HabitExtra>>
  /** habits created in the editor, newest last */
  created: Habit[]
  indicators: Record<string, IndicatorConfig>
}

let state: HbState = { edits: {}, extraEdits: {}, created: [], indicators: {} }
const listeners = new Set<() => void>()
const set = (patch: Partial<HbState>) => {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}

export function useHb<T>(select: (s: HbState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => select(state),
    () => select(state),
  )
}

/** Every habit as it is now: mock.ts with the edits, then the created ones, then the archived. */
export function allHabits(s: HbState = state): Habit[] {
  return [...HABITS.map((h) => ({ ...h, ...s.edits[h.code] })), ...s.created, ...ARCHIVED_HABITS]
}
export function findHabit(code: string, s: HbState = state): Habit | undefined {
  return allHabits(s).find((h) => h.code === code)
}
export function extraOf(code: string, s: HbState = state): HabitExtra {
  const base = HABIT_EXTRA[code] ?? { short: '', reminders: [], startIso: '2026-11-15', endIso: null, total: 0, adherence: null, last8: [] }
  return { ...base, ...s.extraEdits[code] }
}
export function indicatorOf(h: Habit, s: HbState = state): { config: IndicatorConfig; stored: boolean } {
  const c = s.indicators[h.code]
  return c ? { config: c, stored: true } : { config: { measure: 'completion', period: h.period, target: null, display: 'ring' }, stored: false }
}
export const isCreated = (code: string) => state.created.some((h) => h.code === code)

const EMPTY_TODAY: HabitToday = { state: 'due', value: 0 }
/** Today's state of a habit; a habit created in the editor starts due with nothing logged. */
export function todayOf(today: Record<string, HabitToday>, code: string): HabitToday {
  return today[code] ?? EMPTY_TODAY
}

export const hbActions = {
  saveHabit(h: Habit, extra: Partial<HabitExtra>, isNew: boolean) {
    if (isNew) set({ created: [...state.created, h], extraEdits: { ...state.extraEdits, [h.code]: extra } })
    else set({ edits: { ...state.edits, [h.code]: h }, extraEdits: { ...state.extraEdits, [h.code]: { ...state.extraEdits[h.code], ...extra } } })
  },
  saveIndicator(code: string, config: IndicatorConfig, reminders: Reminder[]) {
    set({ indicators: { ...state.indicators, [code]: config }, extraEdits: { ...state.extraEdits, [code]: { ...state.extraEdits[code], reminders } } })
  },
  resetIndicator(code: string) {
    const next = { ...state.indicators }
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
