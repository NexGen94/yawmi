/* The one-time tasks, ONE source (features round, N3): the tasks page, the goal page («تحت هذا الهدف»),
   the home page («مهام اليوم» and the late list) and the goals table read and change them here.
   Starts from mock.ts TASKS (the six tasks that lived on goals moved in with ISO dates). Each change has
   ONE toast with «تراجع»; a page may pass its own words (`text`) or none (`silent`). A tick works offline
   and is kept on the device («بانتظار الإرسال»); adding and editing need the connection, which the page
   says (a `Why`), not this file. Not persisted. */
import { useMemo, useSyncExternalStore } from 'react'
import { getMock } from '@/mock/state'
import { TASKS, TODAY, type Task } from './mock'
import { actions } from './store'
import { countWord } from '@/ui/words'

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
const byDue = (a: Task, b: Task) => (a.due ?? '9').localeCompare(b.due ?? '9') || a.createdIso.localeCompare(b.createdIso)
const byDoneAt = (a: Task, b: Task) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '')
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

/* ---------- actions ---------- */
let nextId = 1
type ToastOpts = { text?: string; silent?: boolean }
const say = (text: string, opts: ToastOpts, undo?: () => void) => { if (!opts.silent) actions.toast(opts.text ?? text, { undo }) }

export const taskActions = {
  /** Adds a task; returns its id. Toast «أُضيفت مهمة: …» with «تراجع» (removes it). */
  add(input: Pick<Task, 'title'> & Partial<Omit<Task, 'id' | 'createdIso' | 'done'>>, opts: ToastOpts = {}): string {
    const id = `t-new-${nextId++}`
    const t: Task = { ...input, title: input.title.trim().slice(0, TASK_TITLE_MAX), note: input.note?.slice(0, TASK_NOTE_MAX), id, done: false, createdIso: TODAY.iso }
    const before = state.tasks
    set([...before, t])
    say(`أُضيفت مهمة: ${t.title}`, opts, () => set(before))
    return id
  },
  /** Changes a task's fields (title, due, estimate, goal, note). Toast «حُفظت المهمة: …». */
  edit(id: string, patch: Partial<Omit<Task, 'id' | 'createdIso'>>, opts: ToastOpts = {}) {
    const before = state.tasks
    const t = findTask(id)
    if (!t) return
    const next = { ...t, ...patch, title: (patch.title ?? t.title).trim().slice(0, TASK_TITLE_MAX) }
    set(before.map((x) => (x.id === id ? next : x)))
    say(`حُفظت المهمة: ${next.title}`, opts, () => set(before))
  },
  /** The check: done (with today's date) or open again. Offline the tick is kept on the device
   *  (`pending`). Toast «أُنجزت: …» / «حُفظت على هذا الجهاز: …» / «أُعيدت مفتوحة: …». */
  toggle(id: string, opts: ToastOpts = {}) {
    const before = state.tasks
    const t = findTask(id)
    if (!t) return
    const offline = getMock().pageState === 'offline'
    const next: Task = t.done ? { ...t, done: false, doneAt: undefined, pending: offline || undefined } : { ...t, done: true, doneAt: TODAY.iso, pending: offline || undefined }
    set(before.map((x) => (x.id === id ? next : x)))
    say(`${t.done ? 'أُعيدت مفتوحة' : offline ? 'حُفظت على هذا الجهاز' : 'أُنجزت'}: ${t.title}`, opts, () => set(before))
  },
  /** Moves a task to another day (undefined = no date). Toast «نُقلت المهمة: …». */
  moveDate(id: string, due: string | undefined, opts: ToastOpts = {}) {
    const before = state.tasks
    const t = findTask(id)
    if (!t) return
    set(before.map((x) => (x.id === id ? { ...x, due } : x)))
    say(`نُقلت المهمة: ${t.title}`, opts, () => set(before))
  },
  /** «نقل الكل إلى اليوم»: every overdue task to today; returns how many moved. One toast. */
  moveOverdueToToday(opts: ToastOpts = {}): number {
    const before = state.tasks
    const late = new Set(overdueTasks(before).map((t) => t.id))
    if (!late.size) return 0
    set(before.map((x) => (late.has(x.id) ? { ...x, due: TODAY.iso } : x)))
    say(`نُقلت إلى اليوم: ${countWord(late.size, 'مهمة')}`, opts, () => set(before))
    return late.size
  },
  /** Links a task to a goal, or frees it (undefined). Toast «رُبطت المهمة بالهدف» / «أُزيلت من الهدف». */
  setGoal(id: string, goalRef: string | undefined, opts: ToastOpts = {}) {
    const before = state.tasks
    const t = findTask(id)
    if (!t) return
    set(before.map((x) => (x.id === id ? { ...x, goalRef } : x)))
    say(goalRef ? `رُبطت المهمة بالهدف: ${t.title}` : `أُزيلت من الهدف: ${t.title}`, opts, () => set(before))
  },
  /** Deletes a task (R9): reversible with the toast's «تراجع» (it comes back in its place). */
  remove(id: string, opts: ToastOpts = {}) {
    const before = state.tasks
    const t = findTask(id)
    if (!t) return
    set(before.filter((x) => x.id !== id))
    say(`حُذفت المهمة: ${t.title}`, opts, () => set(before))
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
