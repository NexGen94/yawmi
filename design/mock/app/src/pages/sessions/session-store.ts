/* The live state of the two session pages: what is chosen, what is running, what was saved. It lives
   outside the components so a session keeps running when the page is left (the shell bar shows it)
   and is found again on return. Times are timestamps: what the screen shows is computed from the
   clock each time it is drawn, never counted by ticks (as web/src/focus/timer.ts does).
   The shell bar reads src/data/store.ts: every start, extend and stop is mirrored there.
   ONE SESSION AT A TIME (all three kinds): a session of another kind is never started over a running
   one, since the running one owns its timers and tones (the meditation's bells are already placed on
   the audio clock). Each page disables its «بدء» with the same words (parts.tsx `SessionBusy`), and the
   three starts below refuse too (a link, a demo entry) with the same sentence as a toast. */
import { countWord, minutesWord } from '@/ui/words'
import { useSyncExternalStore } from 'react'
import { FOCUS_PLANS, type FocusPlan } from '@/data/mock'
import { actions, getStore, useStore, type RunningSession, type SessionKind } from '@/data/store'
import { getMock } from '@/mock/state'
import { BREATH_PATTERNS, BREATH_SUGGESTED, EXTEND_MINUTES, FOCUS_STOPPED, PLAN_HABIT, planHabits, SESSION_BUSY, SESSION_CLOCK, plannedSeconds } from './mock-extra'
import {
  BELL_WORD, MEDITATE_DEFAULT_MINUTES, MEDITATE_HABIT, MEDITATE_HABIT_TITLE, MEDITATE_MAX_MINUTES, MEDITATE_MIN_MINUTES,
  MEDITATE_SETTLE_SECONDS, MEDITATE_TARGET, bellMarks, type MeditateBell,
} from './meditate-extra'
import { bell, vibrate } from './meditate-bell'
import { announce } from '@/ui/StateFrame'

export interface FocusRun {
  startedAt: number
  /** planned minutes (grows with «تمديد») */
  planned: number
  title: string
  planId?: string
  goal?: string
  /** the moment «إنهاء» was pressed: the wrap-up is open, the time is frozen */
  endedAt?: number
  /** (W23) the moment «إيقاف مؤقت» was pressed: the time is frozen until «استئناف», which moves `startedAt`
   *  forward by the pause so the elapsed time never counts it */
  pausedAt?: number
}
export interface SavedNote { minutes: number; planned: number; stage: number; habit: string | null }
/* The only choices of the breathing page: which of the five methods, and the tone. Pace and length
   belong to the method and are fixed (a session is whole cycles: `plannedSeconds`). */
export interface BreathChoice { pattern: string; sound: boolean }
export interface BreathRun { startedAt: number; pattern: string }
export interface BreathCheckin { pattern: string; seconds: number; planned: number }
/* meditation (features round, N6): the length (1–30), the interval bell and the bell's sound (on by
   default: the bell is the reason for the timer, research §4.2). */
export interface MeditateChoice { minutes: number; bell: MeditateBell; sound: boolean }
/** `createdAt` is «بدء» (the settling starts); `startedAt` is when the minutes start (10 s later, or
 *  at «بدء الآن»). Before `startedAt` the screen is the settling phase. */
export interface MeditateRun { createdAt: number; startedAt: number; minutes: number; bell: MeditateBell }
export interface MeditateCheckin { minutes: number; seconds: number }
/** A session saved in this visit: «آخر الجلسات». */
/** What the screen shows of the bells: the ones handled (seconds), how many rang, when the last ripple
 *  started (never under reduced motion), whether it was the end (two ripples), and the end's pause. */
export interface MeditateFx { done: number[]; rung: number; rippleAt: number; double: boolean; ending: boolean }
const FX0: MeditateFx = { done: [], rung: 0, rippleAt: 0, double: false, ending: false }
/** From the end bell to the question: the second ripple starts at 1 s and lasts 2.4 s. */
export const MEDITATE_END_PAUSE_MS = 3600
export interface MeditateEntry { id: number; clock: string; minutes: number; seconds: number; planned: number; answer: string | null }

interface SessState {
  /* focus */
  plans: FocusPlan[]
  stopped: FocusPlan[]
  minutes: number
  planId: string | null
  goal: string | null
  focus: FocusRun | null
  saved: SavedNote | null
  focusExtra: number
  /* breath */
  choice: BreathChoice
  choiceTouched: boolean
  breath: BreathRun | null
  checkin: BreathCheckin | null
  breathExtra: number
  /* meditate */
  meditateChoice: MeditateChoice
  meditate: MeditateRun | null
  meditateCheckin: MeditateCheckin | null
  meditateFx: MeditateFx
  /** minutes past the habit's target (the habit was already done): they stay in the meditation log */
  meditateExtra: number
  /** whole minutes saved today in this visit (the week card adds them to today) */
  meditateToday: number
  meditateLog: MeditateEntry[]
}

function freshChoice(): BreathChoice {
  const id = BREATH_SUGGESTED[getMock().time]
  const p = BREATH_PATTERNS.find((x) => x.id === id) ?? BREATH_PATTERNS[0]
  return { pattern: p.id, sound: false }
}

let state: SessState = {
  plans: FOCUS_PLANS.map((p) => ({ ...p })),
  stopped: FOCUS_STOPPED.map((p) => ({ ...p })),
  minutes: 25,
  planId: null,
  goal: null,
  focus: null,
  saved: null,
  focusExtra: 0,
  choice: freshChoice(),
  choiceTouched: false,
  breath: null,
  checkin: null,
  breathExtra: 0,
  meditateChoice: { minutes: MEDITATE_DEFAULT_MINUTES, bell: 'none', sound: true },
  meditate: null,
  meditateCheckin: null,
  meditateFx: FX0,
  meditateExtra: 0,
  meditateToday: 0,
  meditateLog: [],
}
const listeners = new Set<() => void>()
function set(patch: Partial<SessState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export function useSess<T>(select: (s: SessState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state))
}
export const getSess = () => state

/* ---------- focus: the numbers of the running session ---------- */
/** The stage of the plant, 0 to 4: min(4, floor(5 × elapsed ÷ planned)) (focus/calc.ts). */
export const plantStage = (elapsedMin: number, planned: number) => (planned > 0 && elapsedMin > 0 ? Math.min(4, Math.floor((5 * elapsedMin) / planned)) : 0)
export function clockText(totalSeconds: number) {
  const t = Math.max(0, Math.floor(totalSeconds))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}
/** «2:05 مساءً» from minutes since midnight. */
export function wallClock(minutes: number) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'صباحاً' : 'مساءً'}`
}

/* ---------- one session at a time ---------- */
/** The session running now when it is of another kind than `kind` (it blocks a start), else null. */
export function busyWith(kind: SessionKind): RunningSession | null {
  const s = getStore().session
  return s && s.kind !== kind ? s : null
}
/** The same, as a hook for the pages (re-renders when the shell's session changes). */
export const useBusyWith = (kind: SessionKind): RunningSession | null => useStore((s) => (s.session && s.session.kind !== kind ? s.session : null))
/** A start of `kind` while another session runs: refused, and said once. */
function refused(kind: SessionKind): boolean {
  if (!busyWith(kind)) return false
  actions.toast(SESSION_BUSY)
  return true
}

/* ---------- the shell bar mirrors the running session ---------- */
function mirrorFocus(run: FocusRun) {
  actions.startSession('focus', run.title, run.planned, { startedAt: run.startedAt })
}

export const sess = {
  /* choices */
  setMinutes(n: number) { set({ minutes: n, planId: null }) },
  choosePlan(p: FocusPlan) { set({ planId: p.id, minutes: p.minutes, goal: p.goal ?? state.goal }) },
  clearPlan() { set({ planId: null }) },
  setGoal(goal: string | null) { set({ goal }) },
  /** Applies ?plan= and ?goal= once (the links from home, goals and quick access). */
  applyQuery(plan?: string, goal?: string) {
    const p = plan ? state.plans.find((x) => x.id === plan) : undefined
    if (p && state.planId !== p.id) set({ planId: p.id, minutes: p.minutes, goal: p.goal ?? goal ?? state.goal })
    else if (goal && state.goal !== goal && !p) set({ goal })
  },

  /* plans: favourite, stop, activate, create */
  toggleFavorite(id: string) {
    const before = state.plans
    const next = state.plans.map((p) => (p.id === id ? { ...p, favorite: !p.favorite } : p))
    const p = next.find((x) => x.id === id)!
    set({ plans: next })
    actions.toast(p.favorite ? `أُضيفت إلى المفضلة: ${p.title}` : `أُزيلت من المفضلة: ${p.title}`, { undo: () => set({ plans: before }) })
  },
  stopPlan(id: string) {
    const before = { plans: state.plans, stopped: state.stopped, planId: state.planId }
    const p = state.plans.find((x) => x.id === id)
    if (!p) return
    set({ plans: state.plans.filter((x) => x.id !== id), stopped: [...state.stopped, p], planId: state.planId === id ? null : state.planId })
    actions.toast(`أُوقفت الخطة: ${p.title}`, { undo: () => set(before) })
  },
  activatePlan(id: string) {
    const p = state.stopped.find((x) => x.id === id)
    if (!p) return
    set({ stopped: state.stopped.filter((x) => x.id !== id), plans: [...state.plans, p] })
    actions.toast(`فُعّلت الخطة: ${p.title}`)
  },
  addPlan(p: FocusPlan) {
    set({ plans: [...state.plans, p] })
    actions.toast(`حُفظت الخطة: ${p.title}`)
  },

  /* the session */
  /** Returns false (and starts nothing) while a session of another kind runs. */
  startFocus(input: { minutes: number; title: string; planId?: string; goal?: string }): boolean {
    if (refused('focus')) return false
    const run: FocusRun = { startedAt: Date.now(), planned: input.minutes, title: input.title, planId: input.planId, goal: input.goal }
    set({ focus: run, saved: null })
    mirrorFocus(run)
    return true
  },
  /** Demo entry: a session already past its planned time (for the index and screenshots). */
  startFocusAt(input: { minutes: number; title: string; planId?: string; goal?: string; elapsedMin: number; ended?: boolean }) {
    if (refused('focus')) return
    const now = Date.now()
    const run: FocusRun = { startedAt: now - input.elapsedMin * 60_000, planned: input.minutes, title: input.title, planId: input.planId, goal: input.goal, endedAt: input.ended ? now : undefined }
    set({ focus: run, saved: null })
    if (input.ended) actions.stopSession()
    else mirrorFocus(run)
  },
  /** The shell bar shows a session this page did not start (the mock toolbar): adopt it. */
  adoptFromShell() {
    const s = getStore().session
    if (!s || s.kind !== 'focus' || state.focus) return
    set({ focus: { startedAt: s.startedAt, planned: s.minutes, title: s.title } })
  },
  extend() {
    if (!state.focus) return
    const run = { ...state.focus, planned: state.focus.planned + EXTEND_MINUTES }
    set({ focus: run })
    mirrorFocus(run)
    actions.toast(`أُضيف إلى الجلسة ${minutesWord(EXTEND_MINUTES)}`)
  },
  /** (W23) Freezes the clock. The shell bar keeps its own start (it has no pause), so it is only a
   *  glance while the screen is hidden. */
  pauseFocus() {
    const f = state.focus
    if (!f || f.endedAt || f.pausedAt) return
    set({ focus: { ...f, pausedAt: Date.now() } })
  },
  resumeFocus() {
    const f = state.focus
    if (!f || f.endedAt || !f.pausedAt) return
    const run: FocusRun = { ...f, startedAt: f.startedAt + (Date.now() - f.pausedAt), pausedAt: undefined }
    set({ focus: run })
    mirrorFocus(run)
  },
  endFocus() {
    if (!state.focus) return
    // ended while paused: the time stops where the pause began
    set({ focus: { ...state.focus, endedAt: state.focus.pausedAt ?? Date.now(), pausedAt: undefined } })
    actions.stopSession()
  },
  saveFocus(opts: { rating: number | null; next: string; atPlanned?: boolean }) {
    const run = state.focus
    if (!run || !run.endedAt) return
    const elapsed = (run.endedAt - run.startedAt) / 60_000
    const minutes = opts.atPlanned ? run.planned : Math.max(0, Math.round(elapsed))
    const habitCode = run.planId ? PLAN_HABIT[run.planId] : undefined
    const habit = habitCode ? planHabits().find((h) => h.code === habitCode) : undefined
    set({
      focus: null,
      saved: { minutes, planned: run.planned, stage: plantStage(opts.atPlanned ? run.planned : elapsed, run.planned), habit: habit ? `أُضيف ${minutesWord(minutes)} إلى «${habit.title}»` : null },
      focusExtra: state.focusExtra + minutes,
    })
    actions.toast(`حُفظت الجلسة: ${minutesWord(minutes)}`)
  },
  discardFocus() {
    const run = state.focus
    if (!run) return
    set({ focus: null })
    actions.toast('أُلغيت الجلسة، ولم يُسجَّل شيء', { undo: () => set({ focus: run }) })
  },
  /** The shell stopped the session (toolbar): nothing is running any more. */
  dropFocus() { if (state.focus && !state.focus.endedAt) set({ focus: null }) },

  /* breath */
  setChoice(patch: Partial<BreathChoice>) { set({ choice: { ...state.choice, ...patch }, choiceTouched: true }) },
  pickPattern(id: string) {
    if (BREATH_PATTERNS.some((x) => x.id === id)) set({ choice: { ...state.choice, pattern: id }, choiceTouched: true })
  },
  /** The time of day changed: an untouched choice follows the hour's suggestion. */
  followTime() { if (!state.choiceTouched && !state.breath) set({ choice: freshChoice() }) },
  /** Starts the chosen method (or `pattern`), `elapsed` seconds in (a demo entry starts inside a hold). */
  startBreath(opts: { pattern?: string; elapsed?: number } = {}): boolean {
    if (refused('breath')) return false
    const id = opts.pattern ?? state.choice.pattern
    const p = BREATH_PATTERNS.find((x) => x.id === id) ?? BREATH_PATTERNS[0]
    const startedAt = Date.now() - (opts.elapsed ?? 0) * 1000
    set({ breath: { startedAt, pattern: p.id }, checkin: null })
    actions.startSession('breath', `التنفّس · ${p.title}`, plannedSeconds(p) / 60, { startedAt })
    return true
  },
  /** Ends the session: under a second it was nothing; otherwise the one question follows. The whole
   *  seconds done are kept as they are (never rounded up to the end): only a session that reached its
   *  last whole cycle counts as complete. */
  endBreath(elapsedMs: number) {
    const run = state.breath
    if (!run) return
    actions.stopSession()
    if (elapsedMs < 1000) return set({ breath: null })
    const planned = plannedSeconds(BREATH_PATTERNS.find((x) => x.id === run.pattern)!)
    set({ breath: null, checkin: { pattern: run.pattern, seconds: Math.min(planned, Math.floor(elapsedMs / 1000)), planned } })
  },
  /** Demo entry: the question after a full session of the chosen method. */
  demoCheckin(early = false) {
    const p = BREATH_PATTERNS.find((x) => x.id === state.choice.pattern) ?? BREATH_PATTERNS[0]
    const planned = plannedSeconds(p)
    set({ breath: null, checkin: { pattern: p.id, seconds: early ? Math.floor(planned * 0.4) : planned, planned } })
  },
  answer(feeling: string | null) {
    const ci = state.checkin
    if (!ci) return
    const done = ci.seconds >= ci.planned
    // a complete session counts its minutes ROUNDED: every method is five minutes rounded to whole cycles
    // (299, 300 or 304 s), so each one adds 5 (cyclic sighing's 4:59 too; review M-1)
    set({ checkin: null, breathExtra: state.breathExtra + (done ? Math.round(ci.seconds / 60) : 0) })
    const p = BREATH_PATTERNS.find((x) => x.id === ci.pattern)!
    actions.toast(done ? `حُفظت الجلسة: ${p.title} · ${countWord(p.cycles, 'دورة')} · ${clockText(ci.seconds)}${feeling ? ` · ${feeling}` : ''}` : `حُفظت جلسة لم تكتمل: ${clockText(ci.seconds)} من ${clockText(ci.planned)}`)
  },
  dropBreath() { if (state.breath) set({ breath: null }) },

  /* meditate */
  setMeditate(patch: Partial<MeditateChoice>) {
    const next = { ...state.meditateChoice, ...patch }
    next.minutes = Math.min(MEDITATE_MAX_MINUTES, Math.max(MEDITATE_MIN_MINUTES, Math.round(next.minutes)))
    // «كل 5 دقائق» needs a session longer than 5 minutes
    if (next.bell === 'every5' && next.minutes <= 5) next.bell = 'none'
    const soundChanged = next.sound !== state.meditateChoice.sound
    set({ meditateChoice: next })
    // muted during a session: the strokes still to come are cancelled; sound back: they are placed again
    if (soundChanged && state.meditate) scheduleMeditateAudio(state.meditate)
  },
  /** «بدء التأمل»: the settling phase, then the minutes. `elapsed` seconds into the minutes (a demo
   *  entry: the bells before it count as past), or `settleLeft` seconds of settling left. The bells are
   *  placed on the audio clock now (the click), and a store-level clock marks them on screen. */
  startMeditate(opts: { elapsed?: number; settleLeft?: number } = {}): boolean {
    if (refused('meditate')) return false
    const c = state.meditateChoice
    const now = Date.now()
    const startedAt = opts.elapsed !== undefined ? now - opts.elapsed * 1000 : now + (opts.settleLeft ?? MEDITATE_SETTLE_SECONDS) * 1000
    const run: MeditateRun = { createdAt: Math.min(now, startedAt - MEDITATE_SETTLE_SECONDS * 1000), startedAt, minutes: c.minutes, bell: c.bell }
    const past = opts.elapsed !== undefined ? bellTimes(run).filter((t) => t <= (opts.elapsed ?? 0)) : []
    set({ meditate: run, meditateCheckin: null, meditateFx: { ...FX0, done: past } })
    mirrorMeditate(run)
    scheduleMeditateAudio(run)
    startMeditateClock()
    return true
  },
  /** «بدء الآن»: the settling ends at once. */
  beginMeditateNow() {
    const run = state.meditate
    if (!run || Date.now() >= run.startedAt) return
    const next = { ...run, startedAt: Date.now() }
    set({ meditate: next })
    mirrorMeditate(next)
    scheduleMeditateAudio(next)
    meditateTick()
  },
  /** Ends the session after `elapsedMs` of its minutes (0 or less during the settling). Under one
   *  whole minute nothing is kept and nothing is said (research §4.7); otherwise the one question. */
  endMeditate(elapsedMs: number) {
    const run = state.meditate
    if (!run) return
    stopMeditateClock()
    const seconds = Math.min(run.minutes * 60, Math.floor(Math.max(0, elapsedMs) / 1000))
    // an early end silences the strokes still to come; a full one lets the last stroke ring out
    if (seconds < run.minutes * 60) bell.cancel()
    bell.release()
    actions.stopSession()
    if (seconds < 60) return set({ meditate: null, meditateFx: FX0 })
    set({ meditate: null, meditateFx: FX0, meditateCheckin: { minutes: run.minutes, seconds } })
  },
  /** Demo entry: the question after a full session of the chosen length. */
  demoMeditateCheckin() {
    stopMeditateClock()
    bell.cancel()
    bell.release() // the strokes cancelled above are let go too (the demo kept them pending before)
    if (state.meditate) actions.stopSession()
    const m = state.meditateChoice.minutes
    set({ meditate: null, meditateFx: FX0, meditateCheckin: { minutes: m, seconds: m * 60 } })
  },
  /** The answer (or «تجاوز»): the whole minutes go to the habit through addMinutes, with the words of
   *  research §4.7; minutes past a habit already done stay in the meditation log. One toast; its
   *  «تراجع» takes back the habit, the week's minutes and the «آخر الجلسات» row together. */
  answerMeditate(answer: string | null) {
    const ci = state.meditateCheckin
    if (!ci) return
    const whole = Math.floor(ci.seconds / 60)
    const full = ci.seconds >= ci.minutes * 60
    const before = getStore().habitToday[MEDITATE_HABIT] ?? { state: 'due', value: 0 }
    const already = before.state === 'done' || before.state === 'pending'
    const after = before.value + whole
    const reached = after >= MEDITATE_TARGET
    const offline = getMock().pageState === 'offline'
    const saved = full ? `حُفظت الجلسة: ${minutesWord(whole)}` : `حُفظت جلسة لم تكتمل: ${clockText(ci.seconds)} من ${minutesWord(ci.minutes)}`
    let text: string
    if (already) text = `${saved}. العادة مكتملة اليوم.`
    else if (reached && offline) text = `حُفظت على هذا الجهاز: ${MEDITATE_HABIT_TITLE}`
    else if (reached && full && before.value > 0) text = `سُجّلت: ${MEDITATE_HABIT_TITLE}`
    else if (reached) text = `${saved} · سُجّلت «${MEDITATE_HABIT_TITLE}»`
    else text = full ? `${saved} · ${after} من ${MEDITATE_TARGET} في «${MEDITATE_HABIT_TITLE}»` : `${saved} · ${after} من ${MEDITATE_TARGET} في العادة`
    const r = actions.addMinutes(MEDITATE_HABIT, whole, { silent: true })
    const prev = { meditateExtra: state.meditateExtra, meditateToday: state.meditateToday, meditateLog: state.meditateLog }
    const entry: MeditateEntry = { id: Date.now(), clock: wallClock(SESSION_CLOCK[getMock().time]), minutes: whole, seconds: ci.seconds, planned: ci.minutes, answer }
    set({
      meditateCheckin: null,
      meditateExtra: state.meditateExtra + (r.already ? whole : 0),
      meditateToday: state.meditateToday + whole,
      meditateLog: [entry, ...state.meditateLog].slice(0, 3),
    })
    actions.toast(text, {
      undo: () => {
        if (r.changed) actions.setHabit(MEDITATE_HABIT, r.before)
        set(prev)
      },
    })
  },
}

/** «التأمل · 10 دقائق»: the session's title, on its page and in the shell's session bar. */
export const meditateTitle = (minutes: number) => `التأمل · ${minutesWord(minutes)}`
/** «10 دقائق · جرس عند المنتصف»: the line under the title on the session page. */
export const meditateMeta = (minutes: number, bell: MeditateBell) => `${minutesWord(minutes)} · ${BELL_WORD[bell]}`
/** Shows the running meditation in the shell's session bar (one bar for every kind of session). */
function mirrorMeditate(run: MeditateRun) {
  actions.startSession('meditate', meditateTitle(run.minutes), run.minutes, { startedAt: run.startedAt })
}

/* ---------- the meditation clock: the bells on screen, wherever the page is ----------
   The sound is already placed on the audio clock (meditate-bell.ts). This clock only marks the bells
   on screen and in words. It runs in the store, not in the session page, so leaving the page keeps the
   session going (returning shows the question); and it catches up in one step after a hidden tab
   (whose timers the browser throttles): every bell that became due meanwhile is marked rung, the end
   is announced, and the question follows. */
let meditateTimer = 0
let meditateEndTimer = 0
const reducedMotion = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }
/** The bells of a run in seconds from its start: the start (0), the interval bells, the end. */
export const bellTimes = (run: Pick<MeditateRun, 'minutes' | 'bell'>) => [0, ...bellMarks(run.minutes, run.bell), run.minutes * 60]
function scheduleMeditateAudio(run: MeditateRun) {
  if (!state.meditateChoice.sound) return bell.cancel()
  const total = run.minutes * 60
  bell.schedule(bellTimes(run).filter((t) => !state.meditateFx.done.includes(t)).map((t) => ({ at: run.startedAt + t * 1000, strokes: t === total ? 2 : 1 })))
}
function startMeditateClock() {
  stopMeditateClock()
  meditateTimer = window.setInterval(meditateTick, 250)
  document.addEventListener('visibilitychange', meditateTick)
}
function stopMeditateClock() {
  window.clearInterval(meditateTimer)
  window.clearTimeout(meditateEndTimer)
  document.removeEventListener('visibilitychange', meditateTick)
}
function meditateTick() {
  const run = state.meditate
  const fx = state.meditateFx
  if (!run || fx.ending) return
  // the shell bar was stopped elsewhere (the mock toolbar), or holds another session (never through the
  // pages: one session at a time): the meditation ends as on «إنهاء», its strokes still to come cancelled
  if (getStore().session?.kind !== 'meditate') return sess.endMeditate(Date.now() - run.startedAt)
  const elapsed = (Date.now() - run.startedAt) / 1000
  if (elapsed < 0) return
  const total = run.minutes * 60
  const due = bellTimes(run).filter((t) => t <= elapsed && !fx.done.includes(t))
  if (!due.length) return
  const isEnd = due.includes(total)
  const reduced = reducedMotion()
  set({ meditateFx: { done: [...fx.done, ...due], rung: fx.rung + due.length, rippleAt: reduced ? fx.rippleAt : Date.now(), double: isEnd, ending: isEnd } })
  vibrate(isEnd ? [120, 900, 120] : 120)
  announce(isEnd ? 'رنّ الجرس. انتهت الجلسة' : due.length === 1 && due[0] === 0 ? 'بدأت الجلسة. رنّ الجرس' : 'رنّ الجرس')
  if (isEnd) {
    window.clearInterval(meditateTimer)
    // the question follows once the two ripples have spread (one second apart, 2.4 s each)
    meditateEndTimer = window.setTimeout(() => sess.endMeditate(total * 1000), reduced ? 1500 : MEDITATE_END_PAUSE_MS)
  }
}
