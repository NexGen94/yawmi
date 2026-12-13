/* The figures of the habits board (glass sample): one kind of mark per habit per day, for a week (the
   six marks of the week strings) or a month (the log's own monthMarks, plus today from the store).
   No numbers of its own: the log is the only source. */
import { TODAY, type Habit, type HabitToday } from '@/data/mock'
import { monthMarks, type HabitsState } from '@/data/habits'

/** done · pend (done, waiting to be sent) · part (part of the target) · miss (nothing logged) ·
 *  rest (a skip or a rest day: it neither counts nor breaks the run) · off (not scheduled, or outside the
 *  cycle) · due (today, not yet logged) · future. */
export type BoardKind = 'done' | 'pend' | 'part' | 'miss' | 'rest' | 'off' | 'due' | 'future'

/** The words of each mark, for the table's cells (never colour alone). */
export const BOARD_WORD: Record<BoardKind, string> = {
  done: 'منجزة', pend: 'منجزة، بانتظار الإرسال', part: 'جزء من الهدف', miss: 'لم تُسجَّل', rest: 'يوم راحة أو تخطٍّ',
  off: 'غير مجدولة', due: 'مستحقة اليوم', future: 'لم يأتِ بعد',
}
/** A run joins its neighbours: these two marks connect to each other. */
export const JOINS = (k: BoardKind | undefined) => k === 'done' || k === 'pend'

const WEEK_KIND: Record<string, BoardKind> = { '1': 'done', p: 'pend', '0': 'miss', '-': 'off', t: 'due', s: 'rest' }
/** A week string («1101p-t», oldest first) as marks. A week that is over has no «due» day. */
export const weekKinds = (week: string): BoardKind[] => week.split('').map((c) => WEEK_KIND[c] ?? 'off')

/** Today's mark from the store row. */
export function todayKind(h: Habit, t: HabitToday): BoardKind {
  if (t.state === 'done') return 'done'
  if (t.state === 'pending') return 'pend'
  if (t.state === 'skipped' || t.state === 'vacation') return 'rest'
  if (t.slipped) return 'miss'
  if (t.value > 0) return 'part'
  return h.week[6] === '-' ? 'off' : 'due'
}

export const TODAY_DAY = +TODAY.iso.slice(8, 10)
/** The days of a month in the board: November (the running one) or October (only its last day is in the
 *  cycle: «بدأت الدورة في 31 أكتوبر», the same words as the calendar above). */
export function monthKinds(h: Habit, month: 10 | 11, s: HabitsState, t: HabitToday): BoardKind[] {
  const len = month === 11 ? 30 : 31
  const marks = monthMarks(h.code, 2026, month, s)
  return Array.from({ length: len }, (_, i) => {
    const d = i + 1
    if (month === 10 && d < 31) return 'off'
    if (month === 11 && d > TODAY_DAY) return 'future'
    if (month === 11 && d === TODAY_DAY) return todayKind(h, t)
    const m = marks[i]
    return m === 2 ? 'done' : m === 1 ? 'part' : m === 0 ? 'miss' : 'off'
  })
}
