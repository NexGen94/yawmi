/* The live state of the mock, started from mock.ts: what a tap changes. Shared by every page, so a
   habit ticked on the home page is ticked on the habits page too. Not persisted.
   Use: const today = useStore((s) => s.habitToday); actions.tickHabit('water') */
import { useSyncExternalStore } from 'react'
import { getMock, setMock, type TimeOfDay } from '@/mock/state'
import { HABIT_TODAY, HABITS, MOOD_TODAY, SETTINGS, type Habit, type HabitToday } from './mock'
import { countWord } from '@/ui/words'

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
  /** epoch ms when it started */
  startedAt: number
  /** the planned length in minutes */
  minutes: number
  /** epoch ms when the planned time is over (startedAt + minutes); past it, the bar counts up (+m:ss) */
  endsAt: number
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
  /** The AI consent, ONE source for every page that asks the AI (the day's «اقتراح أولويات», the
   *  weekly review, «اسأل», the settings). It starts NOT given in the mock (SETTINGS.ai.consented), so
   *  the first AI request anywhere shows the consent once; then it is remembered for the session
   *  (the time-of-day reset keeps it). */
  aiConsent: boolean
  /** «إرسال رسالتي ورؤيتي أيضاً», part of the same consent */
  aiPersonal: boolean
  /** Layers the shell owns: the ask layer and the quick-log sheet. */
  askOpen: boolean
  quickLogOpen: boolean
  /** The single-key shortcuts («/», «G» then a letter, «N») on this device. Ctrl+K and Escape stay.
   *  A setting in «هذا الجهاز» turns them off (WCAG 2.1.4, 06-review م13). */
  singleKeys: boolean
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
    aiConsent: SETTINGS.ai.consented,
    aiPersonal: false,
    askOpen: false,
    quickLogOpen: false,
    singleKeys: true,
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
  preTick.clear()
  const keep = { session: state.session, aiConsent: state.aiConsent, aiPersonal: state.aiPersonal, singleKeys: state.singleKeys }
  state = { ...fresh(time), ...keep }
  emit()
}

/** What a row held before it was ticked (or stepped to its target): an untick goes back to it. */
const preTick = new Map<string, HabitToday>()
const EMPTY_TODAY: HabitToday = { state: 'due', value: 0 }

let toastId = 1
/** each toast's timer and the time it has left (it pauses while hovered or focused) */
const timers = new Map<number, { t: number; left: number; at: number }>()
/** The last input was a key (not a pointer): a toast then lives 10 s, long enough to reach «تراجع»
 *  with the keyboard (06-review B9). */
let keyboardLast = false
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => { keyboardLast = true }, true)
  window.addEventListener('pointerdown', () => { keyboardLast = false }, true)
}

export const actions = {
  /* ---------- toasts: «سُجّلت · تراجع», 5 seconds (10 after a key press); paused on hover or focus;
     Alt+Z runs the undo of the toast on screen ---------- */
  toast(text: string, opts: { undo?: () => void; tone?: 'ok' | 'warn'; ms?: number } = {}) {
    const id = toastId++
    set((s) => ({ toasts: [...s.toasts.slice(-1), { id, text, undo: opts.undo, tone: opts.tone }] }))
    const left = opts.ms ?? (keyboardLast ? 10_000 : 5000)
    timers.set(id, { t: window.setTimeout(() => actions.dismissToast(id), left), left, at: Date.now() })
    return id
  },
  dismissToast(id: number) {
    window.clearTimeout(timers.get(id)?.t)
    timers.delete(id)
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
  },
  /** stops the clock of a toast (the pointer is over it, or the focus is inside it) */
  pauseToast(id: number) {
    const x = timers.get(id)
    if (!x || x.t === 0) return
    window.clearTimeout(x.t)
    timers.set(id, { t: 0, left: Math.max(1500, x.left - (Date.now() - x.at)), at: Date.now() })
  },
  resumeToast(id: number) {
    const x = timers.get(id)
    if (!x || x.t !== 0) return
    timers.set(id, { t: window.setTimeout(() => actions.dismissToast(id), x.left), left: x.left, at: Date.now() })
  },
  /** Alt+Z: the undo of the toast on screen, if it has one. */
  undoLast(): boolean {
    const t = state.toasts[state.toasts.length - 1]
    if (!t?.undo) return false
    t.undo()
    actions.dismissToast(t.id)
    return true
  },
  setSingleKeys(on: boolean) {
    set({ singleKeys: on })
  },

  /* ---------- habits ---------- */
  setHabit(code: string, next: HabitToday) {
    set((s) => ({ habitToday: { ...s.habitToday, [code]: next } }))
  },
  /** The check mark: logs the habit done. Offline it is kept on the device: «بانتظار الإرسال».
   *  `habit` lets a page log a habit that is not in mock.ts (one created in the editor). */
  tickHabit(code: string, habit?: Habit) {
    const h = habit ?? HABITS.find((x) => x.code === code)
    const before = state.habitToday[code] ?? EMPTY_TODAY
    if (!h) return
    const offline = getMock().pageState === 'offline'
    if (before.state !== 'done' && before.state !== 'pending') preTick.set(code, before)
    actions.setHabit(code, { ...before, state: offline ? 'pending' : 'done', value: Math.max(before.value, h.target || 1), at: 'الآن' })
    actions.toast(offline ? `حُفظت على هذا الجهاز: ${h.title}` : `سُجّلت: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  /** A tap on a done row: takes the log back (the app allows it while unsent, else says so). The row
   *  goes back to what it held before the tick (a partial «10 دقيقة» stays 10), or to nothing. */
  untickHabit(code: string, habit?: Habit) {
    const h = habit ?? HABITS.find((x) => x.code === code)
    const before = state.habitToday[code] ?? EMPTY_TODAY
    if (!h) return
    const prior = preTick.get(code)
    preTick.delete(code)
    actions.setHabit(code, prior ? { ...prior, state: 'due' } : { state: 'due', value: 0 })
    actions.toast(`أُلغي التسجيل: ${h.title}`, {
      undo: () => {
        if (prior) preTick.set(code, prior)
        actions.setHabit(code, before)
      },
    })
  },
  /** «+5»: adds the step; reaching the target marks it done. */
  addStep(code: string, habit?: Habit) {
    const h = habit ?? HABITS.find((x) => x.code === code)
    const before = state.habitToday[code] ?? EMPTY_TODAY
    if (!h || !h.step) return
    const value = before.value + h.step
    const reached = h.period === 'day' && value >= h.target
    if (reached && before.state !== 'done') preTick.set(code, before)
    actions.setHabit(code, { ...before, value, state: reached ? 'done' : before.state, at: reached ? 'الآن' : before.at })
    actions.toast(`أُضيف ${countWord(h.step, h.unit)}: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  skipHabit(code: string, habit?: Habit) {
    const h = habit ?? HABITS.find((x) => x.code === code)
    const before = state.habitToday[code] ?? EMPTY_TODAY
    if (!h) return
    actions.setHabit(code, { ...before, state: 'skipped' })
    actions.toast(`تُخطّيت اليوم: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  /** Takes back a skip or a vacation day. */
  unskipHabit(code: string) {
    const before = state.habitToday[code] ?? EMPTY_TODAY
    actions.setHabit(code, { ...before, state: 'due' })
  },
  /** An abstain habit: logs a slip. */
  slipHabit(code: string, habit?: Habit) {
    const h = habit ?? HABITS.find((x) => x.code === code)
    const before = state.habitToday[code] ?? EMPTY_TODAY
    if (!h) return
    actions.setHabit(code, { ...before, state: 'done', slipped: true, at: 'الآن' })
    actions.toast(`سُجّل انزلاق: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },
  /** «إجازة»: today does not count, and the streak is kept. */
  vacationHabit(code: string, habit?: Habit) {
    const h = habit ?? HABITS.find((x) => x.code === code)
    const before = state.habitToday[code] ?? EMPTY_TODAY
    if (!h) return
    actions.setHabit(code, { ...before, state: 'vacation' })
    actions.toast(`إجازة اليوم: ${h.title}`, { undo: () => actions.setHabit(code, before) })
  },

  /* ---------- the day ----------
     One toast per save: the page passes its own words and its own undo (which runs after the store's
     part of the undo); `silent` saves without a toast (a deep link that opens a closed day). */
  saveMorning(opts: { text?: string; undo?: () => void; silent?: boolean } = {}) {
    const was = state.morningSaved
    set({ morningSaved: true })
    if (opts.silent) return
    actions.toast(opts.text ?? 'حُفظ الصباح', { undo: () => { set({ morningSaved: was }); opts.undo?.() } })
  },
  closeDay(mood?: number, opts: { text?: string; undo?: () => void; silent?: boolean } = {}) {
    const was = { dayClosed: state.dayClosed, moodToday: state.moodToday }
    set((s) => ({ dayClosed: true, moodToday: mood ?? s.moodToday }))
    if (opts.silent) return
    actions.toast(opts.text ?? 'أُغلق اليوم، وحُفظ المزاج معه', { undo: () => { set(was); opts.undo?.() } })
  },
  reopenDay() {
    set({ dayClosed: false })
  },
  setMood(mood: number | null) {
    set({ moodToday: mood })
  },

  /* ---------- sessions: the bar in the shell ---------- */
  /** `startedAt` for a session that began earlier (a page mirroring its own running session). */
  startSession(kind: 'focus' | 'breath', title: string, minutes: number, opts: { startedAt?: number } = {}) {
    const startedAt = opts.startedAt ?? Date.now()
    set({ session: { kind, title, minutes, startedAt, endsAt: startedAt + minutes * 60_000 } })
    setMock({ session: true })
  },
  stopSession() {
    set({ session: null })
    setMock({ session: false })
  },

  /* ---------- the AI consent (one for the whole app) ---------- */
  grantConsent(personal = false) {
    set({ aiConsent: true, aiPersonal: personal })
  },
  withdrawConsent() {
    set({ aiConsent: false, aiPersonal: false })
  },
  setConsentPersonal(personal: boolean) {
    set({ aiPersonal: personal })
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
  if (on && !state.session) {
    const startedAt = Date.now() - (17 * 60_000 + 46_000) // 32:14 left of 50
    set({ session: { kind: 'focus', title: 'كتابة عميقة', minutes: 50, startedAt, endsAt: startedAt + 50 * 60_000 } })
  }
  if (!on && state.session) set({ session: null })
}
