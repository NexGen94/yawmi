/* Words and states of the habits pages: Arabic counted nouns, dates, clock times, schedules, and the
   status of a habit (فعّالة، منجزة، متأخرة، مؤرشفة) as the app computes it (progress/state.ts). */
import { CURRENT_GROUP, HABIT_GROUPS, OUTCOMES, WEEK_PROGRESS, type Habit, type HabitGroup, type HabitToday } from '@/data/mock'
import type { Reminder } from './mock-extra'

/* ---------- counted nouns: 1, 2, 3–10, 11+ ---------- */
const NOUNS: Record<string, [string, string, string, string]> = {
  'دقيقة': ['دقيقة واحدة', 'دقيقتان', 'دقائق', 'دقيقة'],
  'جلسة': ['جلسة واحدة', 'جلستان', 'جلسات', 'جلسة'],
  'مرة': ['مرة واحدة', 'مرتان', 'مرات', 'مرة'],
  'بطاقة': ['بطاقة واحدة', 'بطاقتان', 'بطاقات', 'بطاقة'],
  'يوم': ['يوم واحد', 'يومان', 'أيام', 'يوماً'],
  'أسبوع': ['أسبوع واحد', 'أسبوعان', 'أسابيع', 'أسبوعاً'],
  'ساعة': ['ساعة واحدة', 'ساعتان', 'ساعات', 'ساعة'],
  'تذكير': ['تذكير واحد', 'تذكيران', 'تذكيرات', 'تذكيراً'],
  'عادة': ['عادة واحدة', 'عادتان', 'عادات', 'عادة'],
}
/** «85 دقيقة»، «3 دقائق»، «دقيقتان». A fraction keeps the singular: «14.3 دقيقة». */
export function amount(n: number, unit: string): string {
  const f = NOUNS[unit]
  if (!f) return `${n} ${unit}`
  if (!Number.isInteger(n)) return `${n} ${f[3]}`
  if (n === 1) return f[0]
  if (n === 2) return f[1]
  const last = n % 100
  return `${n} ${last >= 3 && last <= 10 ? f[2] : f[3]}`
}

/* ---------- dates and times ---------- */
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
export const WEEKDAY_FULL = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
function parse(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}
/** «الأحد، 15 نوفمبر 2026» */
export function dayLong(iso: string): string {
  const d = parse(iso)
  return d ? `${WEEKDAY_FULL[d.getDay()]}، ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : iso
}
/** «15 نوفمبر» */
export function dayShort(iso: string): string {
  const d = parse(iso)
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : iso
}
export function daysBetween(a: string, b: string): number | null {
  const x = parse(a)
  const y = parse(b)
  return x && y ? Math.round((y.getTime() - x.getTime()) / 86_400_000) : null
}
export function addDays(iso: string, n: number): string {
  const d = parse(iso) ?? new Date(2026, 10, 15)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** «19:30» → «7:30 مساءً» */
export function clock(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const am = h < 12
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${am ? 'صباحاً' : 'مساءً'}`
}
/** the times a reminder can take: every half hour from 5:00 to 23:30 */
export const TIMES = Array.from({ length: 38 }, (_, i) => {
  const mins = 5 * 60 + i * 30
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${mins % 60 === 0 ? '00' : '30'}`
})
/** «كل يوم»، «الأحد والثلاثاء والخميس»، «أيام العمل» */
export function daysWord(days: number[]): string {
  const s = [...days].sort((a, b) => a - b)
  if (s.length === 7) return 'كل يوم'
  if (s.length === 0) return 'بلا أيام'
  if (s.join() === '0,1,2,3,4') return 'من الأحد إلى الخميس'
  const names = s.map((d) => WEEKDAY_FULL[d])
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join('، ')} و${names[names.length - 1]}`
}
export const reminderLine = (r: Reminder) => `${clock(r.time)} · ${daysWord(r.days)}`

/** «كل يومين»، «كل 3 أيام» */
export function everyWord(n: number): string {
  if (n === 2) return 'كل يومين'
  return `كل ${amount(n, 'يوم')}`
}

/* ---------- groups and outcomes ---------- */
export const groupTitle = (g: HabitGroup) => HABIT_GROUPS.find((x) => x.key === g)?.title ?? ''
export const outcomeTitle = (code?: string) => OUTCOMES.find((o) => o.code === code)?.title ?? ''

/* ---------- status, as the app computes it ---------- */
export type HabitStatus = 'active' | 'done' | 'late' | 'archived'
export type StatusFilter = 'active' | 'done' | 'late' | 'all'
export type Scope = 'today' | 'week' | 'cycle'

/** done: the period's target reached today · late: a scheduled day before today left without a log
 *  (abstain: a slip today or yesterday; weekly: under the week's pace) · archived · else active. */
export function statusOf(h: Habit, t: HabitToday): HabitStatus {
  if (h.archived) return 'archived'
  const yesterday = h.week[5]
  if (h.kind === 'abstain') return t.slipped || yesterday === '0' ? 'late' : 'active'
  if (h.period === 'week') {
    const done = (WEEK_PROGRESS[h.code] ?? 0) + (t.state === 'done' || t.state === 'pending' ? 1 : 0)
    if (done >= h.target) return 'done'
    return h.code === 'english-talk' ? 'late' : 'active'
  }
  if (t.state === 'done' || t.state === 'pending') return 'done'
  return yesterday === '0' ? 'late' : 'active'
}
export function matches(s: HabitStatus, f: StatusFilter): boolean {
  return f === 'all' || s === f
}
export function inScope(h: Habit, scope: Scope): boolean {
  if (h.archived) return true
  if (scope === 'week') return h.period === 'week'
  if (scope === 'today') return h.week[6] !== '-'
  return true
}
/** The impact sentence of a late habit (the coral second line of its row). */
export function lateNote(h: Habit, t: HabitToday): string {
  if (h.kind === 'abstain') return t.slipped ? 'انزلاق اليوم · تبدأ الأيام النظيفة من الغد' : 'انزلاق أمس · اليوم يبدأ من جديد'
  if (h.period === 'week') return `دون الوتيرة: ${WEEK_PROGRESS[h.code] ?? 0} من ${h.target}`
  return 'لم تُسجَّل أمس'
}
export const STATUS_WORD: Record<HabitStatus, string> = { active: 'فعّالة', done: 'منجزة', late: 'متأخرة', archived: 'مؤرشفة' }
export const currentGroup = CURRENT_GROUP
