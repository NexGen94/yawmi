/* المهام: words and groupings of the tasks page (no state here; the store is src/data/tasks.ts).
   Every date is said in words («اليوم»، «غداً»، «متأخرة 3 أيام»، «بعد 4 أيام»); counted nouns go
   through countWord; outcome codes render with <Code> where they show. */
import { GOALS, OUTCOMES, TODAY, type Goal, type Task } from '@/data/mock'
import { baseStatusWord } from '@/data/links'
import { DUE_CHIPS, daysFromToday, dayFromToday, type TaskScope } from '@/data/tasks'
import { MONTHS, WEEKDAYS, countWord } from '@/ui'

/* ---------- days ---------- */
const dateOf = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)))
/** «17 نوفمبر» */
export const dayMonth = (iso: string) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`
/** «الثلاثاء 17 نوفمبر» */
export const longDay = (iso: string) => `${WEEKDAYS[dateOf(iso).getUTCDay()]} ${dayMonth(iso)}`

/* (request: goals/model.ts `relative()` and data/tasks.ts `byDue` are not shared from src/data, so the
   page keeps its own; this one also says a far date as «28 نوفمبر».) */
/** The due date of an open task in words: «اليوم»، «غداً»، «متأخرة يومين»، «بعد 4 أيام»، «بلا موعد». */
export function dueWord(t: Pick<Task, 'due'>): string {
  if (!t.due) return 'بلا موعد'
  const d = daysFromToday(t.due)
  if (d < 0) return `متأخرة ${countWord(-d, 'يوم', 'acc')}`
  if (d === 0) return 'اليوم'
  if (d === 1) return 'غداً'
  if (d < 7) return `بعد ${countWord(d, 'يوم', 'acc')}`
  return dayMonth(t.due)
}
/** When a done task was done: «أُنجزت اليوم»، «أُنجزت أمس»، «أُنجزت 12 نوفمبر». */
export function doneWord(t: Pick<Task, 'doneAt'>): string {
  if (!t.doneAt) return 'منجزة'
  const d = daysFromToday(t.doneAt)
  return d === 0 ? 'أُنجزت اليوم' : d === -1 ? 'أُنجزت أمس' : `أُنجزت ${dayMonth(t.doneAt)}`
}
/** «30 د» (the row) and «30 دقيقة» (spoken). */
export const estimateShort = (m: number) => (m >= 60 && m % 60 === 0 ? `${m / 60} س` : `${m} د`)
export function estimateLong(m: number): string {
  if (m < 60) return countWord(m, 'دقيقة')
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${countWord(h, 'ساعة')} و${countWord(r, 'دقيقة')}` : countWord(h, 'ساعة')
}

/* ---------- goals ---------- */
const GOAL_BY_REF = new Map(GOALS.map((g) => [g.ref, g]))
export const goalOf = (ref?: string): Goal | undefined => (ref ? GOAL_BY_REF.get(ref) : undefined)
export const outcomeTitle = (code: string) => OUTCOMES.find((o) => o.code === code)?.title ?? ''
/** Goals a task may be linked to: not «منجز» and not «متوقف», plus the one it already has. */
export function goalChoices(current?: string): Goal[] {
  return GOALS.filter((g) => g.ref === current || !['منجز', 'متوقف'].includes(baseStatusWord(g)))
}

/* ---------- counts in words ---------- */
/** «5 مهام مفتوحة»، «مهمتان مفتوحتان»، «مهمة واحدة مفتوحة». */
export function openWord(n: number): string {
  if (n === 0) return 'لا مهام مفتوحة'
  if (n === 2) return 'مهمتان مفتوحتان'
  return `${countWord(n, 'مهمة')} مفتوحة`
}
/** «2 متأخرتان»، «3 متأخرة»، «1 متأخرة». */
export function lateWord(n: number): string {
  return n === 2 ? '2 متأخرتان' : `${n} متأخرة`
}

/* ---------- scopes and sections ---------- */
export const SCOPE_EMPTY: Record<TaskScope, string> = {
  today: 'يوم بلا مهام. تُضاف من الحقل أعلاه، أو تُنقل من «القادمة».',
  upcoming: 'لا مهام قادمة. ما يُعطى موعداً بعد اليوم يظهر هنا، مرتّباً بالأيام.',
  nodate: 'لا مهام بلا موعد. ما يُضاف دون تاريخ ينتظر هنا حتى يُعطى يوماً.',
  done: `لا مهام منجزة في آخر ${countWord(30, 'يوم')}. ما يُؤشَّر يظهر هنا بيوم إنجازه.`,
}
/** The date chip the quick add starts on, by scope. */
export const DEFAULT_CHIP: Record<TaskScope, (typeof DUE_CHIPS)[number]['id']> = { today: 'today', upcoming: 'tomorrow', nodate: 'none', done: 'today' }
/** The scope a due date lands in (for the toast after a quick add). */
export function scopeWordOf(due?: string): string {
  if (!due) return 'بلا موعد'
  return due <= TODAY.iso ? 'اليوم' : 'القادمة'
}

export interface Section { key: string; title: string; late?: boolean; tasks: Task[] }

const byDue = (a: Task, b: Task) => (a.due ?? '9').localeCompare(b.due ?? '9') || a.createdIso.localeCompare(b.createdIso) || a.id.localeCompare(b.id)
const byDoneAt = (a: Task, b: Task) => (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || byDue(a, b)

/** The section key of a task inside a scope (from the task as it was when the list was drawn). */
function sectionKey(t: Task, scope: TaskScope): string {
  if (scope === 'today') return t.due && t.due < TODAY.iso ? 'overdue' : 'today'
  if (scope === 'upcoming') return t.due && daysFromToday(t.due) <= 7 ? t.due : 'later'
  if (scope === 'done') return t.doneAt ?? 'older'
  return 'all'
}
function sectionTitle(key: string, scope: TaskScope): { title: string; late?: boolean } {
  if (scope === 'today') return key === 'overdue' ? { title: 'متأخرة', late: true } : { title: 'اليوم' }
  if (scope === 'upcoming') {
    if (key === 'later') return { title: 'لاحقاً' }
    return { title: key === dayFromToday(1) ? `غداً · ${dayMonth(key)}` : longDay(key) }
  }
  if (scope === 'done') {
    if (key === 'older') return { title: 'قبل ذلك' }
    const d = daysFromToday(key)
    return { title: d === 0 ? 'اليوم' : d === -1 ? `أمس · ${dayMonth(key)}` : longDay(key) }
  }
  return { title: 'بلا موعد' }
}

/** The rows of one scope in their sections. `snap` holds rows kept in place after a tick (the task as
 *  it was then): they keep their section and their place until the scope changes. */
export function sectionsOf(scope: TaskScope, rows: Task[], snap: Map<string, Task>): Section[] {
  const keyed = rows.map((t) => ({ t, s: snap.get(t.id) ?? t }))
  const sort = scope === 'done' ? byDoneAt : byDue
  keyed.sort((a, b) => sort(a.s, b.s))
  const order: string[] = []
  const map = new Map<string, Task[]>()
  for (const { t, s } of keyed) {
    const k = sectionKey(s, scope)
    if (!map.has(k)) { map.set(k, []); order.push(k) }
    map.get(k)!.push(t)
  }
  if (scope === 'upcoming') order.sort((a, b) => (a === 'later' ? 1 : b === 'later' ? -1 : a.localeCompare(b)))
  return order.map((k) => ({ key: k, ...sectionTitle(k, scope), tasks: map.get(k)! }))
}

/** «تجميع بالهدف»: a section per goal (in outcome order), «بلا هدف» last; within one, by date. */
export function goalSections(rows: Task[], snap: Map<string, Task>, scope: TaskScope): (Section & { goal?: Goal })[] {
  const sort = scope === 'done' ? byDoneAt : byDue
  const keyed = rows.map((t) => ({ t, s: snap.get(t.id) ?? t })).sort((a, b) => sort(a.s, b.s))
  const map = new Map<string, Task[]>()
  for (const { t } of keyed) map.set(t.goalRef ?? '', [...(map.get(t.goalRef ?? '') ?? []), t])
  const goalIdx = (ref: string) => (ref ? GOALS.findIndex((g) => g.ref === ref) : 9999)
  return [...map.keys()].sort((a, b) => goalIdx(a) - goalIdx(b)).map((ref) => {
    const g = goalOf(ref)
    return { key: ref || 'free', title: g ? g.title : 'بلا هدف', goal: g, tasks: map.get(ref)! }
  })
}
