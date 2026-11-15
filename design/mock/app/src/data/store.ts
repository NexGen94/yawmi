/* The live state of the mock, started from mock.ts: what a tap changes. Shared by every page, so a
   habit ticked on the home page is ticked on the habits page too. Not persisted.
   Use: const today = useStore((s) => s.habitToday); actions.tickHabit('water') */
import { useSyncExternalStore } from 'react'
import { getMock, setMock, type TimeOfDay } from '@/mock/state'
import { HABIT_TODAY, HABITS, MOOD_TODAY, type HabitToday } from './mock'

export interface Toast {
  id: number
  text: string
  /** The undo action: shows «تراجع». */
  undo?: () => void
  tone?: 'ok' | 'warn'
}

export interface RunningSession {
  kind: 'focus' | 'breath'
  title: string
  /** epoch ms when it ends */
  endsAt: number
  minutes: number
}

export interface StoreState {
  time: TimeOfDay
  habitToday: Record<string, HabitToday>
  /** The morning journal is saved today. Starts true after the morning (time ≠ morning). */
  morningSaved: boolean
  /** The day is closed (the evening saved). */
  dayClosed: boolean
  moodToday: number | null
  session: RunningSession | null
  toasts: Toast[]
  /** Layers the shell owns: the ask layer and the quick-log sheet. */
  askOpen: boolean
  quickLogOpen: boolean
}

function fresh(time: TimeOfDay): StoreState {
  const copy: Record<string, HabitToday> = {}
  for (const [k, v] of Object.entries(HABIT_TODAY[time])) copy[k] = { ...v }
  return {
    time,
    habitToday: copy,
    morningSaved: time !== 'morning',
    dayClosed: false,
    moodToday: MOOD_TODAY[time],
    session: null,
    toasts: [],
    askOpen: false,
    quickLogOpen: false,
  }
}

let state: StoreState = fresh(getMock().time)
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

function set(patch: Partial<StoreState> | ((s: StoreState) => Partial<StoreState>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }
  emit()
}

export function getStore(): StoreState {
  return state
}

/** Read a slice of the live state. The selector must return a stable value (a field, not a new object). */
export function useStore<T>(select: (s: StoreState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state))
}

/** Called by the shell when the mock's time of day changes: the day starts again from mock.ts. */
export function resetDay(time: TimeOfDay) {
  const keep = { session: state.session }
  state = { ...fresh(time), ...keep }
  emit()
}

let toastId = 1
const timers = new Map<number, number>()

export const actions = {
  /* ---------- toasts: «سُجّلت · تراجع», 3 to 5 seconds ---------- */
  toast(text: string, opts: { undo?: () => void; tone?: 'ok' | 'warn'; ms?: number } = {}) {
    const id = toastId++
    set((s) => ({ toasts: [...s.toasts.slice(-1), { id, text, undo: opts.undo, tone: opts.tone }] }))
    const t = window.setTimeout(() => actions.dismissToast(id), opts.ms ?? 5000)
    timers.set(id, t)
    return id
  },
  dismissToast(id: number) {
    window.clearTimeout(timers.get(id))
    timers.delete(id)
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },

  /* ---------- habits ---------- */
  setHabit(code: string, next: HabitToday) {
    set((s) => ({ habitToday: { ...s.habitToday, [code]: next } }))
  },
  /** The check mark: logs the habit done. Offline it is kept on the device: «بانتظار الإرسال». */
  tickHabit(code: string) {
    const h = HABITS.find((x) => x.code === code)
    const before = state.habitToday[code]
    if (!h || !before) return
    const offline = getMock().pageState === 'offline'
    actions.setHabit(code, { ...before, state: offline ? 'pending' : 'done', value: Math.max(before.value, h.target || 1), at: 'الآن' })
    actions.toast(offline ? `حُفظت على هذا الجهاز: ${h.title}` : `سُجّلت: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  /** A tap on a done row: takes the log back (the app allows it while unsent, else says so). */
  untickHabit(code: string) {
    const h = HABITS.find((x) => x.code === code)
    const before = state.habitToday[code]
    if (!h || !before) return
    actions.setHabit(code, { state: 'due', value: 0 })
    actions.toast(`أُلغي التسجيل: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  /** «+5»: adds the step; reaching the target marks it done. */
  addStep(code: string) {
    const h = HABITS.find((x) => x.code === code)
    const before = state.habitToday[code]
    if (!h || !before || !h.step) return
    const value = before.value + h.step
    const reached = h.period === 'day' && value >= h.target
    actions.setHabit(code, { ...before, value, state: reached ? 'done' : before.state, at: reached ? 'الآن' : before.at })
    actions.toast(`أُضيف ${h.step} ${h.unit}: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  skipHabit(code: string) {
    const h = HABITS.find((x) => x.code === code)
    const before = state.habitToday[code]
    if (!h || !before) return
    actions.setHabit(code, { ...before, state: 'skipped' })
    actions.toast(`تُخطّيت اليوم: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  unskipHabit(code: string) {
    const before = state.habitToday[code]
    if (!before) return
    actions.setHabit(code, { ...before, state: 'due' })
  },
  /** An abstain habit: logs a slip. */
  slipHabit(code: string) {
    const h = HABITS.find((x) => x.code === code)
    const before = state.habitToday[code]
    if (!h || !before) return
    actions.setHabit(code, { ...before, state: 'done', slipped: true, at: 'الآن' })
    actions.toast(`سُجّل انزلاق: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },

  /* ---------- the day ---------- */
  saveMorning() {
    set({ morningSaved: true })
    actions.toast('حُفظ الصباح')
  },
  closeDay(mood?: number) {
    set((s) => ({ dayClosed: true, moodToday: mood ?? s.moodToday }))
    actions.toast('أُغلق اليوم، وحُفظ المزاج معه')
  },
  reopenDay() {
    set({ dayClosed: false })
  },
  setMood(mood: number | null) {
    set({ moodToday: mood })
  },

  /* ---------- sessions: the bar in the shell ---------- */
  startSession(kind: 'focus' | 'breath', title: string, minutes: number) {
    set({ session: { kind, title, minutes, endsAt: Date.now() + minutes * 60_000 } })
    setMock({ session: true })
  },
  stopSession() {
    set({ session: null })
    setMock({ session: false })
  },

  /* ---------- shell layers ---------- */
  openAsk(open = true) {
    set({ askOpen: open, quickLogOpen: false })
  },
  openQuickLog(open = true) {
    set({ quickLogOpen: open, askOpen: false })
  },
}

/** Ensures a running session exists when the mock control asks for one (extra toolbar switch). */
export function syncSessionFromMock(on: boolean) {
  if (on && !state.session) set({ session: { kind: 'focus', title: 'كتابة عميقة', minutes: 50, endsAt: Date.now() + 32 * 60_000 + 14_000 } })
  if (!on && state.session) set({ session: null })
}
