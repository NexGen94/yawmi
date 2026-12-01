/* التقويم · النموذج (W8). كل يوم يُحسب من المصادر الحيّة نفسها التي تقرؤها الرئيسية والعادات والمهام:
   - العادات: سجل كل عادة (data/habits.ts) لما مضى، وصف اليوم في المتجر لليوم، والجدول لما سيأتي.
     تُجمَع في ثلاث كلمات بلا لوم: «منجزة»، و«لم تُسجَّل»، و«يوم راحة». «لم تُسجَّل» ليست حمراء:
     المرجاني للمتأخر وحده، والتقويم يذكّر ولا يحاسب.
   - المهام المستحقة (data/tasks.ts).
   - الجلسات: جلسات وهمية ثابتة النمط (لا سجل جلسات مؤرَّخاً في المحاكاة)، ومخططة لأيام قادمة.
   - أيام الراحة التي يعلنها المستخدم (data/rest.ts) تحوّل المجدول إلى «يوم راحة». */
import type { Habit, HabitToday, Task } from '@/data/mock'
import { TODAY } from '@/data/mock'
import { entryOn, isScheduled, isoOfOrd, liveHabits, missedWhenEmpty, ordOf, todayEntry, TODAY_ORD, type HabitsState } from '@/data/habits'
import type { RestKind } from '@/data/rest'

export type CalView = 'week' | 'month' | 'agenda'
export type HabitMark = 'done' | 'missed' | 'rest' | 'planned'
export interface DayHabit { habit: Habit; mark: HabitMark }
export interface SessionItem { id: string; kind: 'focus' | 'breath' | 'meditate'; minutes: number; planned: boolean }
export interface DaySummary {
  iso: string
  past: boolean
  today: boolean
  habits: DayHabit[]
  done: number
  missed: number
  rest: number
  planned: number
  tasks: Task[]
  sessions: SessionItem[]
  restKind?: RestKind
}

export const SESSION_WORD: Record<SessionItem['kind'], string> = { focus: 'تركيز', breath: 'تنفّس', meditate: 'تأمل' }
/** Sunday first, like the habits month grid. */
export const WEEK_START = 0
export const dayOfWeek = (iso: string) => new Date(ordOf(iso) * 86_400_000).getUTCDay()
export const addDays = (iso: string, n: number) => isoOfOrd(ordOf(iso) + n)
export const startOfWeek = (iso: string) => addDays(iso, -((dayOfWeek(iso) - WEEK_START + 7) % 7))
export const monthOf = (iso: string) => iso.slice(0, 7)
export const firstOfMonth = (iso: string) => `${monthOf(iso)}-01`
export function addMonths(iso: string, n: number): string {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7) - 1 + n, d = +iso.slice(8, 10)
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate()
  return `${yy}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}
/** The weeks a month grid shows: whole weeks from the one holding the 1st to the one holding the last day. */
export function monthWeeks(iso: string): string[][] {
  const first = firstOfMonth(iso)
  const last = addDays(addMonths(first, 1), -1)
  const weeks: string[][] = []
  for (let s = startOfWeek(first); s <= last; s = addDays(s, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(s, i)))
  return weeks
}
export const weekDays = (iso: string) => Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(iso), i))

/** How often a daily habit comes: every day, or every N days on today's parity. */
function everyN(h: Habit): number {
  if (/كل يومين/.test(h.schedule)) return 2
  const m = /كل (\d+) (?:أيام|يوماً)/.exec(h.schedule)
  return m ? Math.max(1, +m[1]) : 1
}

/** The synthetic sessions of a day: the same on every load (a hash of the day), none the day the user
 *  declared as rest, and a few planned ones ahead. */
function sessionsOn(iso: string, rest: boolean): SessionItem[] {
  const o = ordOf(iso)
  if (o > TODAY_ORD) {
    const ahead = o - TODAY_ORD
    return !rest && [1, 3, 5, 8, 10].includes(ahead) ? [{ id: `${iso}-f`, kind: 'focus', minutes: ahead % 2 ? 45 : 25, planned: true }] : []
  }
  if (rest || o < TODAY_ORD - 60) return []
  const r = Math.abs(Math.imul(o, 2654435761)) % 9
  const out: SessionItem[] = []
  if (r < 5) out.push({ id: `${iso}-f`, kind: 'focus', minutes: r % 2 ? 45 : 25, planned: false })
  if (r === 2 || r === 6) out.push({ id: `${iso}-m`, kind: 'meditate', minutes: 10, planned: false })
  if (r === 3 || r === 7) out.push({ id: `${iso}-b`, kind: 'breath', minutes: 5, planned: false })
  return out
}

export interface Sources {
  hs: HabitsState
  today: Record<string, HabitToday>
  tasks: Task[]
  rest: Record<string, RestKind>
}

const markOf = (state: string): HabitMark => (state === 'done' || state === 'partial' ? 'done' : state === 'skipped' || state === 'vacation' ? 'rest' : 'missed')

export function summarize(iso: string, src: Sources): DaySummary {
  const o = ordOf(iso)
  const past = o < TODAY_ORD
  const isToday = o === TODAY_ORD
  const restKind = src.rest[iso]
  const habits: DayHabit[] = []
  for (const h of liveHabits(src.hs)) {
    if (h.archived) continue
    let mark: HabitMark | null = null
    if (past) {
      const e = entryOn(h.code, iso, src.hs)
      if (e) mark = markOf(e.state)
      else if (isScheduled(h, iso) && missedWhenEmpty(h)) mark = restKind ? 'rest' : 'missed'
    } else if (isToday) {
      const e = todayEntry(h.code, src.today[h.code], src.hs)
      if (e) mark = markOf(e.state)
      else if (h.period === 'day' && isScheduled(h, iso)) mark = restKind ? 'rest' : 'planned'
    } else if (h.period === 'day' && (o - TODAY_ORD) % everyN(h) === 0 && o >= ordOf(h.createdIso)) {
      mark = restKind ? 'rest' : 'planned'
    }
    if (mark) habits.push({ habit: h, mark })
  }
  const count = (m: HabitMark) => habits.filter((x) => x.mark === m).length
  return {
    iso, past, today: isToday, habits,
    done: count('done'), missed: count('missed'), rest: count('rest'), planned: count('planned'),
    tasks: src.tasks.filter((t) => t.due === iso),
    sessions: sessionsOn(iso, !!restKind),
    restKind,
  }
}

/** The one sentence of a day, for a cell's name and the agenda: no blame, only what is there. */
export function daySentence(d: DaySummary): string {
  const bits: string[] = []
  const n = (k: number, one: string, two: string, many: string) => (k === 1 ? one : k === 2 ? two : `${k} ${many}`)
  if (d.done) bits.push(n(d.done, 'عادة منجزة', 'عادتان منجزتان', 'عادات منجزة'))
  if (d.planned) bits.push(n(d.planned, 'عادة مجدولة', 'عادتان مجدولتان', 'عادات مجدولة'))
  if (d.missed) bits.push(n(d.missed, 'عادة لم تُسجَّل', 'عادتان لم تُسجَّلا', 'عادات لم تُسجَّل'))
  if (d.rest) bits.push(d.restKind ? 'يوم راحة' : n(d.rest, 'عادة في راحة', 'عادتان في راحة', 'عادات في راحة'))
  if (d.tasks.length) bits.push(n(d.tasks.length, 'مهمة مستحقة', 'مهمتان مستحقتان', 'مهام مستحقة'))
  if (d.sessions.length) bits.push(n(d.sessions.length, 'جلسة', 'جلستان', 'جلسات'))
  return bits.length ? bits.join('، ') : 'لا شيء في هذا اليوم'
}
export const isEmptyDay = (d: DaySummary) => !d.habits.length && !d.tasks.length && !d.sessions.length
export const TODAY_ISO = TODAY.iso
