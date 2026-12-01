/* «الأهداف»: what the pages of this group read and change. Built from mock.ts (and mock-extra.ts),
   one source for every number: the list, the tables, the detail and the pending drawer all read here.
   Edits are kept in this group's own small store (like data/store.ts), so an edit made on a goal is
   in the pending drawer and the log at once. Not persisted; it starts again on a reload. */
import { useSyncExternalStore } from 'react'
import { MONTHS, arCategory, countWord } from '@/ui/words'
import { relativeDue } from '@/data/tasks'
import { GOALS, OUTCOMES, PENDING_EDITS, TODAY, type Goal, type Outcome, type PaceStatus } from '@/data/mock'
import { actions } from '@/data/store'
import { domainActions, domainKeyOfTitle, domainTitleOf, useDomains } from '@/data/domains'
import { baseStatusWord, getLinks, isPinned, linkActions, habitsOfGoal as linkedHabitsOfGoal, habitsOfOutcome as linkedHabitsOfOutcome, useLinkedData } from '@/data/links'
import { DEFAULT_COLUMNS, EXTRA_MILESTONES, GOAL_STATUS_WORDS, PLAN, SETTLED_EDITS, type TableId } from './mock-extra'
import { hijriSuffix } from '@/lib/hijri'

/* ---------- dates in words ---------- */

const DAY_MS = 86_400_000
const ord = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS)
export const daysBetween = (a: string, b: string) => ord(b) - ord(a)
export const monthName = (m: number) => MONTHS[m - 1]
/** «12 نوفمبر»، «20 يناير 2027» (the year only when it is not this year). */
export function dayLabel(iso: string): string {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10)
  return (y === 2026 ? `${d} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]} ${y}`) + hijriSuffix(iso)
}
/** «يوماً واحداً»، «يومين»، «3 أيام»، «12 يوماً» (a duration: the shared counted noun, accusative). */
export const daysWord = (n: number): string => countWord(n, 'يوم', 'acc')
/** Relative to today: «متأخرة 3 أيام»، «اليوم»، «غداً»، «بعد 6 أيام». */
export function relative(iso: string, done = false): string {
  // the shared rule (data/tasks.ts relativeDue): a milestone is «محطة», feminine like a task
  return done ? 'منجزة' : relativeDue(iso)
}
export const cycleOf = (iso: string) => Math.floor(daysBetween(PLAN.start, iso) / PLAN.cycleDays) + 1
export const cycleStart = (n: number) => isoOf(ord(PLAN.start) + (n - 1) * PLAN.cycleDays)
export function isoOf(o: number): string {
  const d = new Date(o * DAY_MS)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}
export const ordOf = ord

/** Arabic counting: 1 «هدف واحد», 2 «هدفان», 3–10 «3 أهداف», 11+ «12 هدفاً». */
export function counted(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one
  if (n === 2) return two
  return arCategory(n) === 'few' ? `${n} ${few}` : `${n} ${many}`
}
export const goalsWord = (n: number) => counted(n, 'هدف واحد', 'هدفان', 'أهداف', 'هدفاً')
export const outcomesWord = (n: number) => counted(n, 'هدف كبير واحد', 'هدفان كبيران', 'أهداف كبيرة', 'هدفاً كبيراً')

/* ---------- the plan, flattened ---------- */
export interface MilestoneRow {
  id: string
  goal: string
  outcome: string
  title: string
  dueIso: string
  done: boolean
  evidence: string
  criterion?: string
}

const BASE_MILESTONES: MilestoneRow[] = [
  ...GOALS.flatMap((g) => g.milestones.map((m) => ({ id: m.id, goal: g.ref, outcome: g.outcome, title: m.title, dueIso: m.dueIso, done: m.done, evidence: m.done ? 'ملاحظة الإتمام' : '' }))),
  ...EXTRA_MILESTONES.map((m) => ({ id: m.id, goal: m.goal, outcome: GOALS.find((g) => g.ref === m.goal)!.outcome, title: m.title, dueIso: m.dueIso, done: m.done, evidence: m.evidence ?? '', criterion: m.criterion })),
]

export const outcomeOf = (code: string) => OUTCOMES.find((o) => o.code === code)
export const goalOf = (ref: string) => GOALS.find((g) => g.ref === ref)
/** The outcome's domain NOW (data/domains.ts: it may have been changed, or be «بلا مجال»): its title. */
export const domainOf = (o: Outcome) => ({ title: domainTitleOf(o.code) })
export const goalsOf = (code: string) => GOALS.filter((g) => g.outcome === code)
/** (features round) The LIVE habits of a goal or an outcome (data/links.ts): created habits and the
 *  link store's changes included. Components re-render on them through useGoals. */
export const habitsOfGoal = (g: Goal) => linkedHabitsOfGoal(g.ref)
export const habitsOfOutcome = (code: string) => linkedHabitsOfOutcome(code)

/* ---------- the group's store ---------- */
export type EditStatus = 'pending' | 'applied' | 'conflict' | 'failed' | 'superseded' | 'cancelled'
export const EDIT_WORDS: Record<EditStatus, string> = {
  pending: 'معلّق · بانتظار المزامنة',
  applied: 'تمت المزامنة',
  conflict: 'تعارض مع نسخة أخرى',
  failed: 'تعذّرت المزامنة',
  superseded: 'أُزيح بتعديل أحدث',
  cancelled: 'أُلغي',
}
export const EDIT_HINTS: Partial<Record<EditStatus, string>> = {
  pending: 'حُفظ على هذا الجهاز ويُعرض بقيمته الجديدة حتى تتم المزامنة.',
  conflict: 'تغيّرت القيمة على جهاز آخر بعد التعديل، فلم تُطبَّق.',
  superseded: 'حلّ محلّه تعديل أحدث للحقل نفسه.',
  failed: 'لم يُطبَّق؛ يمكن تعديل الحقل من جديد.',
}

export type FieldKey = 'done' | 'due' | 'evidence' | 'status' | 'deadline' | 'target' | 'domain'
export interface Edit {
  id: number
  goal: string
  /** a milestone id, the goal ref for a field of the goal itself, or an outcome code (its domain; then
   *  `goal` is the outcome code too) */
  target: string
  field: string
  key?: FieldKey
  before: string
  after: string
  /** the raw values, to put back on cancel */
  rawBefore?: string | boolean
  rawAfter?: string | boolean
  /** a status edit to «منجز» or «متوقف» released the goal's pin: its place, put back on cancel */
  unpinnedAt?: number
  at: string
  status: EditStatus
}

export interface IndicatorConfig {
  source: 'milestones' | 'linked_habits' | 'tasks'
  display: 'ring' | 'bar' | 'number' | 'sparkline'
  target: string
  reminder: string
  custom: boolean
}

interface GoalsState {
  milestones: Record<string, MilestoneRow>
  goalStatus: Record<string, string>
  goalDeadline: Record<string, string>
  edits: Edit[]
  indicators: Record<string, IndicatorConfig>
  columns: Record<TableId, string[]>
}

let editId = 1
function initial(): GoalsState {
  const milestones: Record<string, MilestoneRow> = {}
  for (const m of BASE_MILESTONES) milestones[m.id] = { ...m }
  const goalStatus: Record<string, string> = {}
  const goalDeadline: Record<string, string> = {}
  for (const g of GOALS) {
    goalStatus[g.ref] = baseStatusWord(g) // the ONE derivation (data/links.ts), pending «الحالة» included
    goalDeadline[g.ref] = g.deadlineLabel
  }
  const edits: Edit[] = []
  for (const p of PENDING_EDITS) {
    const e: Edit = { id: editId++, goal: p.goal, target: p.goal, field: p.field, before: p.before, after: p.after, at: p.at, status: 'pending' }
    if (p.goal === 'g-o4-1') Object.assign(e, { target: 'm-o4-u3', key: 'due', rawBefore: '2026-11-05', rawAfter: '2026-11-12' })
    if (p.field === 'الحالة') Object.assign(e, { key: 'status', rawBefore: 'جارٍ', rawAfter: p.after })
    edits.push(e)
  }
  for (const s of SETTLED_EDITS) edits.push({ id: editId++, ...s })
  return { milestones, goalStatus, goalDeadline, edits, indicators: {}, columns: { ...DEFAULT_COLUMNS } }
}

let state: GoalsState = initial()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
function set(patch: Partial<GoalsState>) {
  state = { ...state, ...patch }
  emit()
}
export function useGoals<T>(select: (s: GoalsState) => T): T {
  // a goal's habits and tasks live in data/ (links, habits, tasks): re-render when they change too
  useLinkedData()
  // an outcome's domain is a plan field too (data/domains.ts): re-render when it changes
  useDomains((s) => s.of)
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => select(state),
    () => select(state),
  )
}
export const getGoals = () => state

const nowLabel = () => 'الآن'
const valueWord = (key: FieldKey, v: string | boolean) =>
  key === 'done' ? (v ? 'منجزة' : 'مفتوحة') : key === 'due' ? dayLabel(String(v)) : String(v) || '—'
const FIELD_LABEL: Record<FieldKey, string> = { done: 'الإنجاز', due: 'الموعد', evidence: 'الدليل', status: 'الحالة', deadline: 'الموعد المستهدف', target: 'المستهدف', domain: 'المجال' }

/** Apply a raw value to its field (no log). */
function applyRaw(target: string, key: FieldKey, v: string | boolean) {
  if (key === 'done' || key === 'due' || key === 'evidence') {
    const m = state.milestones[target]
    if (!m) return
    const next = { ...m, ...(key === 'done' ? { done: !!v } : key === 'due' ? { dueIso: String(v) } : { evidence: String(v) }) }
    set({ milestones: { ...state.milestones, [target]: next } })
  } else if (key === 'status') {
    set({ goalStatus: { ...state.goalStatus, [target]: String(v) } })
    // a pinned goal that is done or stopped leaves «أهدافي الجارية»: its pin slot is released (silently;
    // the status edit has its own toast)
    if ((v === 'منجز' || v === 'متوقف') && isPinned(target)) linkActions.pin(target, false, { silent: true })
  }
  else if (key === 'deadline') set({ goalDeadline: { ...state.goalDeadline, [target]: String(v) } })
  else if (key === 'domain') domainActions.setOf(target, domainKeyOfTitle(String(v)))
}
function rawOf(target: string, key: FieldKey): string | boolean {
  const m = state.milestones[target]
  if (key === 'done') return m?.done ?? false
  if (key === 'due') return m?.dueIso ?? ''
  if (key === 'evidence') return m?.evidence ?? ''
  if (key === 'status') return state.goalStatus[target] ?? ''
  if (key === 'domain') return domainTitleOf(target)
  return state.goalDeadline[target] ?? ''
}

export const goalActions = {
  /** An edit of a plan field: shown at once with «معلّق · بانتظار المزامنة», logged, undoable. */
  edit(goal: string, target: string, key: FieldKey, value: string | boolean, what: string) {
    const before = rawOf(target, key)
    if (before === value) return
    // an older pending edit of the same field is pushed aside
    const edits = state.edits.map((e) => (e.target === target && e.key === key && e.status === 'pending' ? { ...e, status: 'superseded' as const } : e))
    // a done or stopped goal releases its pin (applyRaw); the place is kept so «تراجع» puts it back
    const releases = key === 'status' && (value === 'منجز' || value === 'متوقف') && isPinned(target)
    const unpinnedAt = releases ? getLinks().pinned.indexOf(target) : undefined
    const e: Edit = { id: editId++, goal, target, key, field: FIELD_LABEL[key], before: valueWord(key, before), after: valueWord(key, value), rawBefore: before, rawAfter: value, unpinnedAt, at: nowLabel(), status: 'pending' }
    set({ edits: [e, ...edits] })
    applyRaw(target, key, value)
    actions.toast(`حُفظ التعديل وينتظر المزامنة: ${what}`, { undo: () => goalActions.cancel(e.id, true) })
  },
  /** «إلغاء التعديل»: the shown value goes back to the one before it. */
  cancel(id: number, quiet = false) {
    const e = state.edits.find((x) => x.id === id)
    if (!e) return
    set({ edits: state.edits.map((x) => (x.id === id ? { ...x, status: 'cancelled' as const } : x)) })
    if (e.key && e.rawBefore !== undefined) applyRaw(e.target, e.key, e.rawBefore)
    // the whole action is taken back: the pin it released too, at its old place (unless five are pinned since)
    if (e.unpinnedAt !== undefined && !isPinned(e.target)) linkActions.restorePin(e.target, e.unpinnedAt)
    if (!quiet) actions.toast(`أُلغي التعديل: ${e.field}`, { undo: () => goalActions.reopen(id) })
  },
  reopen(id: number) {
    const e = state.edits.find((x) => x.id === id)
    if (!e) return
    set({ edits: state.edits.map((x) => (x.id === id ? { ...x, status: 'pending' as const } : x)) })
    if (e.key && e.rawAfter !== undefined) applyRaw(e.target, e.key, e.rawAfter)
  },
  /** «إعادة التعديل» of a conflicting edit: a new pending edit with the same value. */
  redo(id: number) {
    const e = state.edits.find((x) => x.id === id)
    if (!e) return
    const again: Edit = { ...e, id: editId++, status: 'pending', at: nowLabel() }
    set({ edits: [again, ...state.edits.map((x) => (x.id === id ? { ...x, status: 'superseded' as const } : x))] })
    actions.toast(`أُعيد التعديل وينتظر المزامنة: ${e.field}`)
  },
  setIndicator(ref: string, c: IndicatorConfig | null) {
    const next = { ...state.indicators }
    if (c) next[ref] = c
    else delete next[ref]
    set({ indicators: next })
    actions.toast(c ? 'حُفظ المؤشر' : 'أُعيد المؤشر إلى الافتراض')
  },
  setColumns(table: TableId, keys: string[]) {
    set({ columns: { ...state.columns, [table]: keys } })
  },
}

/* ---------- derived reads ---------- */
export const allMilestones = (ms: Record<string, MilestoneRow>) => Object.values(ms).sort((a, b) => a.dueIso.localeCompare(b.dueIso))
export const isLate = (m: MilestoneRow) => !m.done && daysBetween(TODAY.iso, m.dueIso) < 0
export const pendingOf = (edits: Edit[]) => edits.filter((e) => e.status === 'pending')
export const pendingFieldsOf = (edits: Edit[], target: string) => pendingOf(edits).filter((e) => e.target === target).map((e) => e.key)
export const statusWord = (st: PaceStatus) => ({ on: 'على الوتيرة', behind: 'خلف الوتيرة', ahead: 'متقدّم', 'not-started': 'لم يبدأ', done: 'منجز' })[st]
export { GOAL_STATUS_WORDS }

/* (features round, G2) A goal's next step: `nextStepOf` in data/links.ts (one rule for the table and home). */

/** (features round) «عادتان · 4 مهام»: what is under a goal, in words (the tree, the card's header). */
export function underWord(habits: number, tasks: number): string {
  const parts = [habits ? countWord(habits, 'عادة') : '', tasks ? countWord(tasks, 'مهمة') : ''].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'لا عادات ولا مهام'
}

/** A goal's pace, from its own numbers: required grows evenly to what is expected today, actual
 *  follows the outcome's shape up to the goal's current share. Cumulative % of the goal's target. */
export function goalPace(g: Goal): { actual: number[]; required: number[] } {
  const o = outcomeOf(g.outcome)!
  const cur = g.target ? (g.current / g.target) * 100 : 0
  if (!o.actual.length) return { actual: [], required: [] }
  const ratio = g.status === 'behind' ? 100 / Math.max(o.pace, 1) : g.status === 'ahead' ? 0.86 : 0.97
  const expected = Math.min(100, cur * ratio || 4)
  const n = o.actual.length
  const lastA = o.actual[n - 1] || 1
  const actual = o.actual.map((v) => Math.round((v / lastA) * cur * 10) / 10)
  const required = o.actual.map((_, i) => Math.round(((expected * i) / (n - 1)) * 10) / 10)
  return { actual, required }
}
