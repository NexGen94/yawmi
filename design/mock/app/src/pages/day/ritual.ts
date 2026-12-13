/* The live state of the two rituals of «اليوم» (mock only): the morning planning (what enters the day,
   how long each takes, the load) and the evening closing (what moved to tomorrow). One copy per moment of
   the mock, like dayState.ts, so changing the time in the toolbar starts that moment again.
   `build…` are pure: they read the mock's own sources (tasks, habits, the morning slots) and return what
   the ritual may offer. */
import { useSyncExternalStore } from 'react'
import { TODAY } from '@/data/mock'
import { isScheduled, liveHabits } from '@/data/habits'
import { overdueTasks, todayTasks, type Task } from '@/data/tasks'
import type { DayKey, Slot } from './dayState'
import { AVAILABLE_OPTIONS, DEFAULT_AVAILABLE, ESTIMATE, RITUAL_SUGGESTED } from './mock-extra'

/* ---------- a tiny keyed store ---------- */
function makeStore<T>(init: () => T) {
  const map = new Map<DayKey, T>()
  const listeners = new Set<() => void>()
  const get = (k: DayKey): T => {
    let v = map.get(k)
    if (!v) { v = init(); map.set(k, v) }
    return v
  }
  const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
  return {
    use: (k: DayKey): T => useSyncExternalStore(subscribe, () => get(k), () => get(k)),
    get,
    patch: (k: DayKey, p: Partial<T> | ((v: T) => Partial<T>)) => {
      const v = get(k)
      map.set(k, { ...v, ...(typeof p === 'function' ? p(v) : p) })
      listeners.forEach((l) => l())
    },
  }
}

/* ---------- the morning ---------- */
export type RitualMode = 'open' | 'skipped' | 'done'
export interface MorningRitual {
  mode: RitualMode
  stage: 0 | 1 | 2
  /** a step the person chose to pass over (it stays reachable) */
  skipped: [boolean, boolean, boolean]
  /** what the person added beyond the default (the default: the priorities and the tasks due today) */
  added: string[]
  /** what the person took out of the default */
  removed: string[]
  est: Record<string, number>
  /** what the review sent to tomorrow */
  moved: string[]
  available: number
}
const freshMorning = (): MorningRitual => ({ mode: 'open', stage: 0, skipped: [false, false, false], added: [], removed: [], est: {}, moved: [], available: DEFAULT_AVAILABLE })
export const morningRitual = makeStore<MorningRitual>(freshMorning)

export type PlanKind = 'priority' | 'task' | 'late' | 'habit' | 'idea'
export interface PlanItem { id: string; title: string; kind: PlanKind; est: number; sub: string }
export const PLAN_GROUPS: { kind: PlanKind; title: string }[] = [
  { kind: 'priority', title: 'أولويات اليوم' },
  { kind: 'task', title: 'مهام اليوم' },
  { kind: 'late', title: 'مهام سابقة تنتظر' },
  { kind: 'habit', title: 'عادات بدقائق' },
  { kind: 'idea', title: 'اقتراحات من الأسبوع' },
]

const taskItem = (t: Task, kind: 'task' | 'late'): PlanItem => ({
  id: `t:${t.id}`, title: t.title, kind, est: t.estimateMin ?? ESTIMATE.byTask,
  sub: kind === 'late' ? 'مستحقة قبل اليوم' : 'مستحقة اليوم',
})

/** Everything the planning may take into the day. A first day (the «فارغة» state) offers nothing. */
export function buildPlanItems(slots: Slot[], tasks: Task[], empty: boolean): PlanItem[] {
  if (empty) return []
  const out: PlanItem[] = []
  slots.forEach((s, i) => {
    if (s.mode !== 'suggested' && s.title.trim()) out.push({ id: `p:${i}`, title: s.title.trim(), kind: 'priority', est: ESTIMATE.byPriority, sub: 'من أولويات الصباح' })
  })
  // a task already taken as a priority is that priority: it is not counted twice
  const titled = new Set(out.map((i) => i.title))
  for (const t of todayTasks(tasks)) if (!titled.has(t.title)) out.push(taskItem(t, 'task'))
  for (const t of overdueTasks(tasks)) if (!titled.has(t.title)) out.push(taskItem(t, 'late'))
  for (const h of liveHabits()) {
    if (h.archived || h.kind !== 'duration' || h.period !== 'day' || !isScheduled(h, TODAY.iso)) continue
    out.push({ id: `h:${h.code}`, title: h.title, kind: 'habit', est: h.target, sub: h.schedule })
  }
  for (const x of RITUAL_SUGGESTED) out.push({ id: x.id, title: x.title, kind: 'idea', est: x.est, sub: x.sub })
  return out
}

/** The first choice: the priorities and the tasks due today (the rest is offered, not assumed). A priority
 *  typed later follows the same rule, so the plan never silently misses it. */
export const inDefault = (i: PlanItem) => i.kind === 'priority' || i.kind === 'task'
export const isChosen = (r: MorningRitual, i: PlanItem) =>
  !r.moved.includes(i.id) && (inDefault(i) ? !r.removed.includes(i.id) : r.added.includes(i.id))

export interface PlanView {
  items: PlanItem[]
  chosen: PlanItem[]
  minutes: (i: PlanItem) => number
  planned: number
  available: number
  /** planned ÷ available, in whole percent */
  pct: number
  over: number
}
export function viewOf(r: MorningRitual, items: PlanItem[]): PlanView {
  const chosen = items.filter((i) => isChosen(r, i))
  const minutes = (i: PlanItem) => r.est[i.id] ?? i.est
  const planned = chosen.reduce((a, i) => a + minutes(i), 0)
  const available = AVAILABLE_OPTIONS.includes(r.available) ? r.available : DEFAULT_AVAILABLE
  return { items, chosen, minutes, planned, available, pct: Math.round((planned / available) * 100), over: Math.max(0, planned - available) }
}

/** The one item to offer for tomorrow when the plan is larger than the time: never a priority, the
 *  smallest that settles the excess, else the largest. */
export function suggestMove(v: PlanView): PlanItem | null {
  if (v.over <= 0) return null
  const pool = v.chosen.filter((i) => i.kind !== 'priority')
  if (!pool.length) return null
  const enough = pool.filter((i) => v.minutes(i) >= v.over).sort((a, b) => v.minutes(a) - v.minutes(b))
  return enough[0] ?? [...pool].sort((a, b) => v.minutes(b) - v.minutes(a))[0]
}

export type LoadTone = 'light' | 'ok' | 'full' | 'over'
export function loadTone(pct: number): LoadTone { return pct > 100 ? 'over' : pct >= 90 ? 'full' : pct >= 40 ? 'ok' : 'light' }
export const LOAD_WORD: Record<LoadTone, string> = { light: 'خفيف', ok: 'مريح', full: 'ممتلئ', over: 'أكبر من الوقت المتاح' }

/* ---------- the evening ---------- */
export interface EveningRitual {
  mode: RitualMode
  stage: 0 | 1 | 2
  skipped: [boolean, boolean, boolean]
  /** the tasks (by id) the closing sent to tomorrow; priorities use the form's own «نُقلت إلى الغد» */
  tomorrow: string[]
}
export const eveningRitual = makeStore<EveningRitual>(() => ({ mode: 'open', stage: 0, skipped: [false, false, false], tomorrow: [] }))
