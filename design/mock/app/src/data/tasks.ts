/* The one-time tasks, ONE source (features round, N3): the tasks page, the goal page («تحت هذا الهدف»),
   the home page («مهام اليوم» and the late list) and the goals table read and change them here.
   Starts from mock.ts TASKS (the six tasks that lived on goals moved in with ISO dates). Each change has
   ONE toast with «تراجع»; a page may pass its own words (`text`) or none (`silent`). Offline, a tick, an
   add and an edit are kept on the device («بانتظار الإرسال», `pending`), as the tasks page and the goal
   card say; a delete needs the connection. Not persisted. */
import { useMemo, useSyncExternalStore } from 'react'
import { getMock } from '@/mock/state'
import { GOALS, TASKS, TODAY, type Task } from './mock'
import { actions } from './store'
import { MONTHS, countWord, lateWord } from '@/ui/words'
import { hijriSuffix } from '@/lib/hijri'

export type { Task }
/** The four scopes of the tasks page, in their order (the URL's `?scope=`). */
export type TaskScope = 'today' | 'upcoming' | 'nodate' | 'done'
export const TASK_SCOPES: { id: TaskScope; label: string }[] = [
  { id: 'today', label: 'اليوم' },
  { id: 'upcoming', label: 'القادمة' },
  { id: 'nodate', label: 'بلا موعد' },
  { id: 'done', label: 'المنجزة' },
]
/** The estimates the form offers, in minutes. */
export const TASK_ESTIMATES = [15, 30, 60, 90, 120]
export const TASK_TITLE_MAX = 200
export const TASK_NOTE_MAX = 500

/* ---------- days ---------- */
const DAY_MS = 86_400_000
const ordOf = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS)
const isoOfOrd = (o: number) => {
  const d = new Date(o * DAY_MS)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}
/** Today plus n days, ISO («2026-11-16» for 1). */
export const dayFromToday = (n: number) => isoOfOrd(ordOf(TODAY.iso) + n)
/** Days from today to `iso` (negative: overdue). */
export const daysFromToday = (iso: string) => ordOf(iso) - ordOf(TODAY.iso)
/** The date chips of the quick add and the form: today, tomorrow, the end of this week (Saturday),
 *  no date. Today is Sunday 15 November, so the week ends Saturday 21. */
export const DUE_CHIPS: { id: 'today' | 'tomorrow' | 'week' | 'none'; label: string; due: string | undefined }[] = [
  { id: 'today', label: 'اليوم', due: TODAY.iso },
  { id: 'tomorrow', label: 'غداً', due: dayFromToday(1) },
  { id: 'week', label: 'هذا الأسبوع', due: dayFromToday(6 - new Date(ordOf(TODAY.iso) * DAY_MS).getUTCDay()) },
  { id: 'none', label: 'بلا موعد', due: undefined },
]

/* ---------- the store ---------- */
export interface TasksState {
  /** every task, in the order they were added (selectors sort) */
  tasks: Task[]
}
let state: TasksState = { tasks: TASKS.map((t) => ({ ...t })) }
const listeners = new Set<() => void>()
function set(tasks: Task[]) {
  state = { tasks }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }
export const getTasks = () => state
/** Read a slice of the tasks state. The selector must return a stable value: `s => s.tasks`, then
 *  sort or filter with the selectors below inside useMemo (or use the hooks at the end). */
export function useTasks<T>(select: (s: TasksState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state))
}
export const findTask = (id: string, tasks: Task[] = state.tasks) => tasks.find((t) => t.id === id)

/* ---------- selectors (pure, on a list) ---------- */
/** The shared task orders (the tasks page imports them): by due day (none last), then created, then id;
 *  done ones newest first. */
export const byDue = (a: Task, b: Task) => (a.due ?? '9').localeCompare(b.due ?? '9') || a.createdIso.localeCompare(b.createdIso) || a.id.localeCompare(b.id)
export const byDoneAt = (a: Task, b: Task) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || byDue(a, b)
/** Open tasks dated before today, oldest first. */
export const overdueTasks = (tasks: Task[] = state.tasks) => tasks.filter((t) => !t.done && t.due && t.due < TODAY.iso).sort(byDue)
/** Open tasks dated today. */
export const todayTasks = (tasks: Task[] = state.tasks) => tasks.filter((t) => !t.done && t.due === TODAY.iso).sort(byDue)
/** Open tasks dated after today, nearest first. */
export const upcomingTasks = (tasks: Task[] = state.tasks) => tasks.filter((t) => !t.done && t.due && t.due > TODAY.iso).sort(byDue)
/** Open tasks without a date, oldest added first. */
export const noDateTasks = (tasks: Task[] = state.tasks) => tasks.filter((t) => !t.done && !t.due).sort(byDue)
/** Done tasks of the last 30 days, newest first. */
export const doneTasks = (tasks: Task[] = state.tasks) => tasks.filter((t) => t.done && (!t.doneAt || daysFromToday(t.doneAt) >= -30)).sort(byDoneAt)
/** Open tasks (any date). */
export const openTasks = (tasks: Task[] = state.tasks) => tasks.filter((t) => !t.done)
/** A goal's tasks (open first by date, then done). */
export const tasksOfGoal = (ref: string, tasks: Task[] = state.tasks) => [...tasks.filter((t) => t.goalRef === ref && !t.done).sort(byDue), ...tasks.filter((t) => t.goalRef === ref && t.done).sort(byDoneAt)]
/** Tasks grouped by goal (Map in first-seen order of the given list; key '' = «بلا هدف», last). */
export function tasksByGoal(tasks: Task[]): Map<string, Task[]> {
  const m = new Map<string, Task[]>()
  for (const t of tasks) if (t.goalRef) m.set(t.goalRef, [...(m.get(t.goalRef) ?? []), t])
  const free = tasks.filter((t) => !t.goalRef)
  if (free.length) m.set('', free)
  return m
}
/** Every scope at once: the overdue tasks sit on top of «اليوم» (the page shows them first). */
export function taskBuckets(tasks: Task[] = state.tasks) {
  return { overdue: overdueTasks(tasks), today: todayTasks(tasks), upcoming: upcomingTasks(tasks), nodate: noDateTasks(tasks), done: doneTasks(tasks) }
}
/** The tasks of one scope (the page's list): «اليوم» = overdue then today. */
export function tasksOfScope(scope: TaskScope, tasks: Task[] = state.tasks): Task[] {
  if (scope === 'today') return [...overdueTasks(tasks), ...todayTasks(tasks)]
  if (scope === 'upcoming') return upcomingTasks(tasks)
  if (scope === 'nodate') return noDateTasks(tasks)
  return doneTasks(tasks)
}
/** The scope a task belongs to now. */
export function scopeOf(t: Task): TaskScope {
  if (t.done) return 'done'
  if (!t.due) return 'nodate'
  return t.due <= TODAY.iso ? 'today' : 'upcoming'
}

/* ---------- actions ----------
   Each «تراجع» puts back ONLY the row(s) its action changed (review round 1): with two toasts alive,
   undoing the older one never reverts the newer action. */
let nextId = 1
type ToastOpts = { text?: string; silent?: boolean }
const say = (text: string, opts: ToastOpts, undo?: () => void) => { if (!opts.silent) actions.toast(opts.text ?? text, { undo }) }
/** The fields a caller may set on a new task: never its id, creation day or done state (`pending`:
 *  added offline, waiting to be sent, as the tasks page does). */
export type TaskInput = Pick<Task, 'title'> & Partial<Pick<Task, 'due' | 'estimateMin' | 'goalRef' | 'note' | 'pending'>>
/** The fields an edit may change: never id, creation day, done or doneAt (the check is `toggle`). */
export type TaskPatch = Partial<Pick<Task, 'title' | 'due' | 'estimateMin' | 'goalRef' | 'note' | 'pending'>>

/** Puts one task back as it was (by id): replaced if it is there. Only a delete's undo passes
 *  `reinsertAt` and re-inserts it; an older edit's undo on a task deleted since does nothing (it used to
 *  bring the deleted task back). */
function restore(old: Task, reinsertAt?: number) {
  const list = state.tasks
  if (list.some((x) => x.id === old.id)) return set(list.map((x) => (x.id === old.id ? old : x)))
  if (reinsertAt === undefined) return
  const index = reinsertAt
  const i = Math.max(0, Math.min(index ?? list.length, list.length))
  set([...list.slice(0, i), old, ...list.slice(i)])
}
/** Changes one task by id and returns the task before the change (undefined when there is none). */
function change(id: string, fn: (t: Task) => Task): Task | undefined {
  const t = findTask(id)
  if (!t) return undefined
  set(state.tasks.map((x) => (x.id === id ? fn(x) : x)))
  return t
}
const cleanTitle = (title: string) => title.trim().slice(0, TASK_TITLE_MAX)
const cleanNote = (note: string | undefined) => (note === undefined ? undefined : note.slice(0, TASK_NOTE_MAX) || undefined)

export const taskActions = {
  /** Adds a task; returns its id ('' and nothing added when the title is empty). Toast «أُضيفت مهمة: …»
   *  with «تراجع» (removes that task only). */
  add(input: TaskInput, opts: ToastOpts = {}): string {
    const title = cleanTitle(input.title)
    if (!title) return ''
    const id = `t-new-${nextId++}`
    const t: Task = { title, due: input.due, estimateMin: input.estimateMin, goalRef: input.goalRef, note: cleanNote(input.note), pending: input.pending || undefined, id, done: false, createdIso: TODAY.iso }
    set([...state.tasks, t])
    say(`أُضيفت مهمة: ${t.title}`, opts, () => set(state.tasks.filter((x) => x.id !== id)))
    return id
  },
  /** Changes a task's fields (title, due, estimate, goal, note): the note is clamped to 500, an empty
   *  title is refused (nothing changes). Toast «حُفظت المهمة: …». */
  edit(id: string, patch: TaskPatch, opts: ToastOpts = {}) {
    if (patch.title !== undefined && !cleanTitle(patch.title)) return
    const clean: TaskPatch = { ...patch }
    if (patch.title !== undefined) clean.title = cleanTitle(patch.title)
    if ('note' in patch) clean.note = cleanNote(patch.note)
    const old = change(id, (t) => ({ ...t, ...clean }))
    if (!old) return
    say(`حُفظت المهمة: ${clean.title ?? old.title}`, opts, () => restore(old))
  },
  /** The check: done (with today's date) or open again. Offline the tick is kept on the device
   *  (`pending`). Toast «أُنجزت: …» / «حُفظت على هذا الجهاز: …» / «أُعيدت مفتوحة: …». */
  toggle(id: string, opts: ToastOpts = {}) {
    const offline = getMock().pageState === 'offline'
    const old = change(id, (t) => (t.done ? { ...t, done: false, doneAt: undefined, pending: offline || undefined } : { ...t, done: true, doneAt: TODAY.iso, pending: offline || undefined }))
    if (!old) return
    say(`${old.done ? 'أُعيدت مفتوحة' : offline ? 'حُفظت على هذا الجهاز' : 'أُنجزت'}: ${old.title}`, opts, () => restore(old))
  },
  /** Moves a task to another day (undefined = no date). Toast «نُقلت المهمة: …». */
  moveDate(id: string, due: string | undefined, opts: ToastOpts = {}) {
    const old = change(id, (t) => ({ ...t, due }))
    if (!old) return
    say(`نُقلت المهمة: ${old.title}`, opts, () => restore(old))
  },
  /** «نقل الكل إلى اليوم»: every overdue task to today; returns how many moved. One toast; its
   *  «تراجع» puts back the dates of exactly those tasks. */
  moveOverdueToToday(opts: ToastOpts = {}): number {
    const moved = overdueTasks(state.tasks)
    if (!moved.length) return 0
    const ids = new Set(moved.map((t) => t.id))
    set(state.tasks.map((x) => (ids.has(x.id) ? { ...x, due: TODAY.iso } : x)))
    say(`نُقلت إلى اليوم: ${countWord(moved.length, 'مهمة')}`, opts, () => {
      const old = new Map(moved.map((t) => [t.id, t.due]))
      set(state.tasks.map((x) => (old.has(x.id) ? { ...x, due: old.get(x.id) } : x)))
    })
    return moved.length
  },
  /** Links a task to a goal, or frees it (undefined). Toast «رُبطت المهمة بالهدف» / «أُزيلت من الهدف». */
  setGoal(id: string, goalRef: string | undefined, opts: ToastOpts = {}) {
    const old = change(id, (t) => ({ ...t, goalRef }))
    if (!old) return
    // the task by its name, the goal by its name
    const g = goalRef ? GOALS.find((x) => x.ref === goalRef) : undefined
    say(goalRef ? `رُبطت «${old.title}» بالهدف: ${g?.title ?? goalRef}` : `أُزيلت من الهدف: ${old.title}`, opts, () => restore(old))
  },
  /** Deletes a task (R9): reversible with the toast's «تراجع» (it comes back at its old place). */
  remove(id: string, opts: ToastOpts = {}) {
    const index = state.tasks.findIndex((x) => x.id === id)
    if (index < 0) return
    const old = state.tasks[index]
    set(state.tasks.filter((x) => x.id !== id))
    say(`حُذفت المهمة: ${old.title}`, opts, () => restore(old, index))
  },
}

/* ---------- hooks ---------- */
/** Every task (re-renders on any change). */
export const useAllTasks = () => useTasks((s) => s.tasks)
/** A goal's tasks, live. */
export function useTasksOfGoal(ref: string): Task[] {
  const tasks = useAllTasks()
  return useMemo(() => tasksOfGoal(ref, tasks), [ref, tasks])
}
/** The buckets, live. */
export function useTaskBuckets() {
  const tasks = useAllTasks()
  return useMemo(() => taskBuckets(tasks), [tasks])
}

/** A due day relative to today, in words, for a feminine item (محطة، مهمة): «متأخرة 3 أيام»، «اليوم»،
 *  «غداً»، «بعد 6 أيام». With `far`, a day a week or more ahead is its date («28 نوفمبر»). ONE source
 *  for the goals pages (`relative`) and the tasks page (`dueWord`). */
export function relativeDue(iso: string, far = false): string {
  const d = daysFromToday(iso)
  if (d < 0) return lateWord(-d)
  if (d === 0) return 'اليوم'
  if (d === 1) return 'غداً'
  if (far && d >= 7) return `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}${hijriSuffix(iso)}`
  return `بعد ${countWord(d, 'يوم', 'acc')}`
}
