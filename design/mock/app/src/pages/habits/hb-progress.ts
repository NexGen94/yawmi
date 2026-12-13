/* Today's progress of one habit toward its target: ONE function for the detail's big ring and the
   list's small ring (glass sample), so the two can never disagree. Plus the streak in words
   (neutral: it says what is, never what was lost). */
import { WEEK_PROGRESS, type Habit, type HabitToday } from '@/data/mock'
import { streakOf, type HabitsState } from '@/data/habits'
import { countWord } from '@/ui/words'
import { extraOf } from './hb-store'

/** `pct` is the ring (null: nothing to measure); `figure` is the centre text; `caption` goes under it. */
export function progressOf(h: Habit, t: HabitToday): { pct: number | null; figure: string; caption: string } {
  const done = t.state === 'done' || t.state === 'pending'
  if (h.kind === 'abstain') return { pct: t.slipped ? 0 : 100, figure: t.slipped ? 'انزلاق' : 'نظيف', caption: `${extraOf(h.code).total} يوماً نظيفاً` }
  if (h.period === 'week') {
    const n = (WEEK_PROGRESS[h.code] ?? 0) + (done ? 1 : 0)
    return { pct: (n / h.target) * 100, figure: `${n}/${h.target}`, caption: 'هذا الأسبوع' }
  }
  if (h.kind === 'boolean') return { pct: done ? 100 : 0, figure: done ? '1/1' : '0/1', caption: 'اليوم' }
  const v = done ? Math.max(t.value, h.target) : t.value
  return { pct: (v / h.target) * 100, figure: `${v}/${h.target}`, caption: h.unit }
}

/** The ring's fill, 0 to 100 (a value past the target stays a full ring). */
export const ringPct = (h: Habit, t: HabitToday): number => Math.max(0, Math.min(100, Math.round(progressOf(h, t).pct ?? 0)))

/** The streak, as the ONE rule of every screen (streakOf with today's row). A weekly habit counts weeks. */
export function streakLine(h: Habit, s: HabitsState, t: HabitToday): { n: number; word: string } {
  const n = streakOf(h, s, t)
  if (n <= 0) return { n, word: '' }
  if (h.kind === 'abstain') return { n, word: `سلسلة نظيفة: ${countWord(n, 'يوم')}` }
  return { n, word: `سلسلة ${countWord(n, h.period === 'week' ? 'أسبوع' : 'يوم')}` }
}
