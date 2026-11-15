/* The habits group's own live state, on top of src/data/store.ts: habits created or edited in the
   editor, and each habit's indicator. Not persisted (like the shared store). Ticks, skips and slips
   stay in the shared store, so a habit ticked here is ticked on the home page too. */
import { useSyncExternalStore } from 'react'
import { ARCHIVED_HABITS, HABITS, type Habit, type HabitToday } from '@/data/mock'
import { actions, getStore } from '@/data/store'
import { getMock } from '@/mock/state'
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

  /* ---- logging: the shared actions for mock.ts habits; the same rules for a created one ---- */
  tick(code: string) {
    if (HABITS.some((h) => h.code === code)) return actions.tickHabit(code)
    const h = findHabit(code)
    const before = todayOf(getStore().habitToday, code)
    if (!h) return
    const offline = getMock().pageState === 'offline'
    actions.setHabit(code, { ...before, state: offline ? 'pending' : 'done', value: Math.max(before.value, h.target || 1), at: 'الآن' })
    actions.toast(offline ? `حُفظت على هذا الجهاز: ${h.title}` : `سُجّلت: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  untick(code: string) {
    if (HABITS.some((h) => h.code === code)) return actions.untickHabit(code)
    const h = findHabit(code)
    const before = todayOf(getStore().habitToday, code)
    actions.setHabit(code, { state: 'due', value: 0 })
    actions.toast(`أُلغي التسجيل: ${h?.title ?? ''}`, { undo: () => actions.setHabit(code, before) })
  },
  step(code: string) {
    if (HABITS.some((h) => h.code === code)) return actions.addStep(code)
    const h = findHabit(code)
    const before = todayOf(getStore().habitToday, code)
    if (!h?.step) return
    const value = before.value + h.step
    const reached = h.period === 'day' && value >= h.target
    actions.setHabit(code, { ...before, value, state: reached ? 'done' : before.state, at: reached ? 'الآن' : before.at })
    actions.toast(`أُضيف ${h.step} ${h.unit}: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  skip(code: string) {
    if (HABITS.some((h) => h.code === code)) return actions.skipHabit(code)
    const h = findHabit(code)
    const before = todayOf(getStore().habitToday, code)
    actions.setHabit(code, { ...before, state: 'skipped' })
    actions.toast(`تُخطّيت اليوم: ${h?.title ?? ''}`, { undo: () => actions.setHabit(code, before) })
  },
  unskip(code: string) {
    const before = todayOf(getStore().habitToday, code)
    actions.setHabit(code, { ...before, state: 'due' })
  },
  slip(code: string) {
    if (HABITS.some((h) => h.code === code)) return actions.slipHabit(code)
    const h = findHabit(code)
    const before = todayOf(getStore().habitToday, code)
    actions.setHabit(code, { ...before, state: 'done', slipped: true, at: 'الآن' })
    actions.toast(`سُجّل انزلاق: ${h?.title ?? ''}`, { undo: () => actions.setHabit(code, before) })
  },
  /** «إجازة»: today does not count, and the streak is kept. */
  vacation(code: string) {
    const h = findHabit(code)
    const before = todayOf(getStore().habitToday, code)
    actions.setHabit(code, { ...before, state: 'vacation' })
    actions.toast(`إجازة اليوم: ${h?.title ?? ''}`, { undo: () => actions.setHabit(code, before) })
  },
}
