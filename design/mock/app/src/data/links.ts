/* What sits under a goal, ONE source (features round, N1 N2 N4):
   - the habit ↔ goal link: ONE goal per habit (R8). It starts from each habit's `goalRef` (mock.ts or the
     editor); a link, unlink or change made here overrides it. The habit's «الخطة» card and the goal's
     «تحت هذا الهدف» card read and change the same link, so a change in either shows in both.
   - the pinned goals «أعمل عليه الآن» (max 5, in pin order), which win in activeGoals().
   - habitsOfGoal / habitsOfOutcome / tasksOfGoal read the LIVE lists (data/habits.ts, data/tasks.ts), so
     a habit created «من هذا الهدف» is under that goal at once.
   - activeGoals(): «أهدافي الجارية» on home (R6).
   Link edits are app edits, not plan edits: no «معلّق · بانتظار المزامنة». Not persisted. */
import { useMemo, useSyncExternalStore } from 'react'
import { ALL_MILESTONES, GOALS, OUTCOMES, PENDING_EDITS, TODAY, type Goal, type Habit, type HabitToday, type Outcome, type PaceStatus } from './mock'
import { getStore, actions, useStore } from './store'
import { countWord } from '@/ui/words'
import { findHabit, liveHabits, useHabits } from './habits'
import { getTasks, tasksOfGoal as tasksOfGoalIn, useTasks, type Task } from './tasks'

export { tasksOfGoal, useTasksOfGoal } from './tasks'

/** At most five goals are pinned «أعمل عليه الآن» (research §3.4). */
export const PIN_MAX = 5
/** A goal is «جارٍ» when it has a dated step within this many days (overdue counts). */
export const ACTIVE_WINDOW_DAYS = 14

export interface LinksState {
  /** overrides over Habit.goalRef, by habit code: a goal ref, or null = unlinked */
  habitGoal: Record<string, string | null>
  /** pinned goals, in pin order */
  pinned: string[]
}
let state: LinksState = { habitGoal: {}, pinned: ['g-o4-1'] }
const listeners = new Set<() => void>()
function set(patch: Partial<LinksState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }
export const getLinks = () => state
/** Read a slice of the links state (a stable value: a field, or `s => s`). */
export function useLinks<T>(select: (s: LinksState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state))
}

const goalByRef = (ref: string | undefined) => (ref ? GOALS.find((g) => g.ref === ref) : undefined)

/* ---------- reads (current state; inside a component use the hooks below or useLinkedData) ---------- */
/** The goal a habit serves now (the override, else its own goalRef), or undefined. */
export function goalRefOf(code: string, s: LinksState = state): string | undefined {
  if (code in s.habitGoal) return s.habitGoal[code] ?? undefined
  return findHabit(code)?.goalRef
}
export const goalOfHabit = (code: string, s: LinksState = state): Goal | undefined => goalByRef(goalRefOf(code, s))
/** The outcome a habit counts toward: its goal's outcome; an outcome-only habit (no goal ever, such as
 *  «تخيّل» or «بلا مشروبات غازية») keeps its own; an unlinked habit has none. */
export function outcomeOfHabit(code: string, s: LinksState = state): string | undefined {
  const g = goalOfHabit(code, s)
  if (g) return g.outcome
  if (code in s.habitGoal) return undefined
  const h = findHabit(code)
  return h?.goalRef ? undefined : h?.outcome
}
/** The live habits (created ones included, archived left out) that serve a goal. */
export const habitsOfGoal = (ref: string, s: LinksState = state): Habit[] => liveHabits().filter((h) => goalRefOf(h.code, s) === ref)
/** The live habits that count toward an outcome. */
export const habitsOfOutcome = (code: string, s: LinksState = state): Habit[] => liveHabits().filter((h) => outcomeOfHabit(h.code, s) === code)
/** Live habits with no goal now (the «ربط عادة موجودة» list: «غير مرتبطة بهدف»). */
export const unlinkedHabits = (s: LinksState = state): Habit[] => liveHabits().filter((h) => !goalRefOf(h.code, s))
export const isPinned = (ref: string, s: LinksState = state) => s.pinned.includes(ref)

/* ---------- actions (one toast each, with «تراجع»; `text` or `silent` as in the other stores) ----------
   Each «تراجع» puts back only the habits its action changed (review round 1). */
type ToastOpts = { text?: string; silent?: boolean }
/** Remembers the link of these habits now; the returned function puts back exactly those links. */
function keepLinks(codes: string[]): () => void {
  const had = codes.map((c) => [c, c in state.habitGoal, state.habitGoal[c]] as const)
  return () => {
    const next = { ...state.habitGoal }
    for (const [c, present, v] of had) {
      if (present) next[c] = v
      else delete next[c]
    }
    set({ habitGoal: next })
  }
}
const say = (text: string, opts: ToastOpts, undo: () => void) => { if (!opts.silent) actions.toast(opts.text ?? text, { undo }) }

export const linkActions = {
  /** Links a habit to a goal (a habit serves one goal: linking moves it from its old goal). */
  link(code: string, goalRef: string, opts: ToastOpts = {}) {
    const undo = keepLinks([code])
    const h = findHabit(code)
    const g = goalByRef(goalRef)
    set({ habitGoal: { ...state.habitGoal, [code]: goalRef } })
    // the habit by its name, the goal by its name (the habit's title was read as the goal's before)
    say(`رُبطت «${h?.title ?? code}» بالهدف: ${g?.title ?? goalRef}`, opts, undo)
  },
  /** «تغيير»: the same as link, with its own words. */
  change(code: string, goalRef: string, opts: ToastOpts = {}) {
    const g = goalByRef(goalRef)
    linkActions.link(code, goalRef, { text: opts.text ?? `انتقلت العادة إلى الهدف: ${g?.title ?? goalRef}`, silent: opts.silent })
  },
  /** «فك الربط»: the habit stays, without a goal. */
  unlink(code: string, opts: ToastOpts = {}) {
    const undo = keepLinks([code])
    const g = goalOfHabit(code)
    set({ habitGoal: { ...state.habitGoal, [code]: null } })
    say(g ? `أُزيلت العادة من الهدف: ${g.title}` : 'أُزيل الربط', opts, undo)
  },
  /** Links several habits at once («ربط عادتين»): one toast. */
  linkMany(codes: string[], goalRef: string, opts: ToastOpts = {}) {
    if (!codes.length) return
    const undo = keepLinks(codes)
    // how many of them leave another goal (one goal per habit, R8): the toast says it
    const moved = codes.filter((c) => { const r = goalRefOf(c); return !!r && r !== goalRef }).length
    const next = { ...state.habitGoal }
    for (const c of codes) next[c] = goalRef
    set({ habitGoal: next })
    const g = goalByRef(goalRef)
    const what = codes.length === 1 ? `«${findHabit(codes[0])?.title ?? codes[0]}»` : countWord(codes.length, 'عادة')
    const movedWord = !moved ? '' : codes.length === 1 ? '، وانتقلت من هدفها السابق' : `، ${moved === 1 ? 'منها عادة واحدة انتقلت' : `منها ${countWord(moved, 'عادة')} انتقلت`} من هدف آخر`
    say(`رُبطت ${what} بالهدف: ${g?.title ?? goalRef}${movedWord}`, opts, undo)
  },
  /** Puts a pin back at its old place, silently (a status edit undone: model.ts). False when five are
   *  pinned since. */
  restorePin(ref: string, at: number): boolean {
    const now = state.pinned.filter((r) => r !== ref)
    if (now.length >= PIN_MAX) return false
    set({ pinned: [...now.slice(0, at), ref, ...now.slice(at)] })
    return true
  },
  /** «أعمل عليه الآن»: pins or unpins a goal. Returns false when five are pinned already (the page
   *  says why: «خمسة أهداف مثبّتة؛ يُلغى تثبيت واحد أولاً.»). */
  pin(ref: string, on: boolean, opts: ToastOpts = {}): boolean {
    const before = state.pinned
    if (on && before.includes(ref)) return true
    if (!on && !before.includes(ref)) return true
    if (on && before.length >= PIN_MAX) return false
    const at = before.indexOf(ref)
    set({ pinned: on ? [...before, ref] : before.filter((r) => r !== ref) })
    const g = goalByRef(ref)
    // «تراجع» puts back this one pin (at its old place), not the whole list
    const undo = () => {
      const now = state.pinned.filter((r) => r !== ref)
      if (on) set({ pinned: now })
      else if (now.length < PIN_MAX) set({ pinned: [...now.slice(0, at), ref, ...now.slice(at)] })
      // five pinned since: the undo cannot put it back, and says so (it was silent before)
      else actions.toast(`تعذّر إرجاع تثبيت «${g?.title ?? ref}»: خمسة أهداف مثبّتة.`)
    }
    say(on ? `ثُبّت الهدف: ${g?.title ?? ref}` : `أُلغي التثبيت: ${g?.title ?? ref}`, opts, undo)
    return true
  },
}

/* ---------- «أهدافي الجارية» ---------- */
export interface ActiveGoal {
  goal: Goal
  outcome: Outcome
  /** current ÷ target, % */
  pct: number
  /** the pace word's status (على الوتيرة / متأخر / متقدّم) */
  status: PaceStatus
  pinned: boolean
  /** the next step, `nextStepOf` (the goals table's «الخطوة التالية» reads the same function) */
  next?: GoalStep
  /** the linked habits due today and how many are done */
  habits: { total: number; due: number; done: number }
  tasksOpen: number
}
/** A goal's own status word at load (the goals page may change it there): «جارٍ»، «منجز»، «متوقف»…
 *  The ONE derivation: `pages/goals/model.ts` (its initial `goalStatus`) and the tasks page call it. */
export function baseStatusWord(g: Goal): string {
  const p = PENDING_EDITS.find((e) => e.goal === g.ref && e.field === 'الحالة')
  if (p) return p.after
  return g.status === 'done' ? 'منجز' : g.status === 'not-started' ? 'متوقف' : 'جارٍ'
}
const DAY_MS = 86_400_000
const ordOf = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS)

/** What activeGoals reads of a milestone (the goals store's MilestoneRow fits). */
export interface MilestoneLike { id: string; goal: string; title: string; dueIso: string; done: boolean }

/** A goal's next step (a milestone or a task); `dueIso` is absent for a task without a date. */
export interface GoalStep { kind: 'milestone' | 'task'; id: string; title: string; dueIso?: string; late: boolean }
const msList = (ms?: MilestoneLike[] | Record<string, MilestoneLike>): MilestoneLike[] =>
  !ms ? ALL_MILESTONES : Array.isArray(ms) ? ms : Object.values(ms)
/** The open dated steps of a goal (milestones and dated tasks), earliest first, overdue included. */
function datedSteps(ref: string, ms: MilestoneLike[], tasks: Task[]) {
  return [
    ...ms.filter((m) => m.goal === ref && !m.done).map((m) => ({ kind: 'milestone' as const, id: m.id, title: m.title, dueIso: m.dueIso })),
    ...tasksOfGoalIn(ref, tasks).filter((t) => !t.done && t.due).map((t) => ({ kind: 'task' as const, id: t.id, title: t.title, dueIso: t.due! })),
  ].sort((a, b) => a.dueIso.localeCompare(b.dueIso))
}
/** THE next-step rule (one source: the goals table's «الخطوة التالية» and the home card «أهدافي الجارية»):
 *  the nearest open milestone or open dated task (overdue first, by date), else the goal's oldest open
 *  task without a date, else none. */
export function nextStepOf(ref: string, milestones?: MilestoneLike[] | Record<string, MilestoneLike>, tasks: Task[] = getTasks().tasks): GoalStep | undefined {
  return stepFrom(datedSteps(ref, msList(milestones), tasks), ref, tasks)
}
/** The rule on the dated steps already sorted (activeGoals computes them once for both uses). */
function stepFrom(dated: ReturnType<typeof datedSteps>, ref: string, tasks: Task[]): GoalStep | undefined {
  if (dated[0]) return { ...dated[0], late: dated[0].dueIso < TODAY.iso }
  const free = tasksOfGoalIn(ref, tasks).filter((t) => !t.done && !t.due).sort((a, b) => a.createdIso.localeCompare(b.createdIso))[0]
  return free ? { kind: 'task', id: free.id, title: free.title, late: false } : undefined
}
export interface ActiveGoalsOptions {
  /** the goals' status words now (the goals page's store `goalStatus`); default baseStatusWord */
  statusWords?: Record<string, string>
  /** the milestones now: the goals page's store `milestones` as it is (a Record by id) or a list;
   *  default ALL_MILESTONES */
  milestones?: MilestoneLike[] | Record<string, MilestoneLike>
  tasks?: Task[]
  today?: Record<string, HabitToday>
  links?: LinksState
}
/** The goals worked on now (R6), ranked. A goal qualifies when its status word is not «منجز» or
 *  «متوقف», its outcome has started, and it is pinned, OR has a linked habit, OR has an open milestone
 *  or dated open task due within 14 days (overdue counts). Order: pinned first (in pin order), then by
 *  the next step's date (earliest first, overdue included; none last), then behind pace first, then
 *  more linked habits due today. The home card shows the first 3 (phone, tablet) or 4 (desk) and
 *  «عرض الكل (n)» with the length. */
export function activeGoals(o: ActiveGoalsOptions = {}): ActiveGoal[] {
  const links = o.links ?? state
  const tasks = o.tasks ?? getTasks().tasks
  const today = o.today ?? getStore().habitToday
  const ms = msList(o.milestones)
  const horizon = ordOf(TODAY.iso) + ACTIVE_WINDOW_DAYS
  const out: ActiveGoal[] = []
  for (const goal of GOALS) {
    const outcome = OUTCOMES.find((x) => x.code === goal.outcome)!
    const word = o.statusWords?.[goal.ref] ?? baseStatusWord(goal)
    if (word === 'منجز' || word === 'متوقف' || outcome.status === 'not-started') continue
    const pinned = links.pinned.includes(goal.ref)
    const habits = habitsOfGoal(goal.ref, links).filter((h) => !h.archived)
    // qualifying needs a DATED step within 14 days; the step shown is the shared rule (nextStepOf)
    const steps = datedSteps(goal.ref, ms, tasks)
    const near = steps[0] && ordOf(steps[0].dueIso) <= horizon ? steps[0] : undefined
    if (!pinned && !habits.length && !near) continue
    const dueToday = habits.filter((h) => h.week[6] !== '-' && h.kind !== 'abstain')
    const doneToday = dueToday.filter((h) => today[h.code]?.state === 'done' || today[h.code]?.state === 'pending')
    out.push({
      goal, outcome, pinned,
      pct: goal.target ? Math.round((goal.current / goal.target) * 100) : 0,
      status: goal.status,
      next: stepFrom(steps, goal.ref, tasks),
      habits: { total: habits.length, due: dueToday.length, done: doneToday.length },
      tasksOpen: tasksOfGoalIn(goal.ref, tasks).filter((t) => !t.done).length,
    })
  }
  const pinOrder = (a: ActiveGoal) => (a.pinned ? links.pinned.indexOf(a.goal.ref) : Infinity)
  return out.sort((a, b) =>
    pinOrder(a) - pinOrder(b)
    || (a.next?.dueIso ?? '9').localeCompare(b.next?.dueIso ?? '9')
    || Number(b.status === 'behind') - Number(a.status === 'behind')
    || (b.habits.due - b.habits.done) - (a.habits.due - a.habits.done))
}

/* ---------- hooks ---------- */
/** Subscribes to every list a goal reads (habits, links, tasks) and returns them: call it at the top of
 *  a component that uses the plain reads above, so it re-renders when any of them changes. */
export function useLinkedData() {
  const habits = useHabits((s) => s)
  const links = useLinks((s) => s)
  const tasks = useTasks((s) => s.tasks)
  return { habits, links, tasks }
}
/** A goal's habits, live. */
export function useHabitsOfGoal(ref: string): Habit[] {
  const { habits, links } = useLinkedData()
  return useMemo(() => habitsOfGoal(ref, links), [ref, links, habits]) // eslint-disable-line react-hooks/exhaustive-deps
}
/** An outcome's habits, live. */
export function useHabitsOfOutcome(code: string): Habit[] {
  const { habits, links } = useLinkedData()
  return useMemo(() => habitsOfOutcome(code, links), [code, links, habits]) // eslint-disable-line react-hooks/exhaustive-deps
}
/** The goal a habit serves, live. */
export function useGoalOfHabit(code: string): Goal | undefined {
  const { habits, links } = useLinkedData()
  return useMemo(() => goalOfHabit(code, links), [code, links, habits]) // eslint-disable-line react-hooks/exhaustive-deps
}
/** «أهدافي الجارية», live (ranked; the card slices). Pass the goals page's status words and milestones
 *  when the caller has them, as the store holds them: `useGoals((s) => s.goalStatus)` and
 *  `useGoals((s) => s.milestones)` (a Record; stable between changes, so the memo holds). */
export function useActiveGoals(o: Omit<ActiveGoalsOptions, 'tasks' | 'links' | 'today'> = {}): ActiveGoal[] {
  const { habits, links, tasks } = useLinkedData()
  const today = useStore((s) => s.habitToday)
  return useMemo(() => activeGoals({ ...o, links, tasks, today }), [links, tasks, today, habits, o.statusWords, o.milestones]) // eslint-disable-line react-hooks/exhaustive-deps
}
