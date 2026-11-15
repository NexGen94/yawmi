/* Extra mock data for the habits group, shaped like mock.ts and derived from it. Fake and neutral.
   The controller may fold these into src/data/mock.ts (listed in the group's report):
   - HABIT_EXTRA: reminders, system flag, date range, schedule detail, totals, adherence, challenge,
     the last 8 periods, a short name for the week grid. (Totals, adherence and a daily habit's last 8
     days are read from the log in src/data/habits.ts since the features round.)
   - PREV_WEEK_STATS, prevWeekString(): the week before (2–8 Nov) for the week card's arrows.
   - OCTOBER_MARKS: the one day of October in the cycle (31 Oct).
   - GOAL_DRAFTS: what «من هدف» fills the editor with for a picked goal. */
import { ARCHIVED_HABITS, GOALS, HABIT_SHORT, HABIT_TODAY, HABITS, OUTCOMES, WEEK_DAYS, type Habit } from '@/data/mock'
import { dayPct, rateOf, totalOf, type HabitsState } from '@/data/habits'
import { getStore } from '@/data/store'

export interface Reminder {
  /** 24h «HH:mm» */
  time: string
  /** 0 Sunday … 6 Saturday */
  days: number[]
}

export interface HabitExtra {
  short: string
  reminders: Reminder[]
  /** A habit that comes from the plan: only its anchor, reminders and identity can change. */
  system?: boolean
  startIso: string
  endIso: string | null
  /** «كل يومين»: every N days from the anchor day */
  everyN?: number
  /** specific weekdays (0 Sunday) */
  weekdays?: number[]
  /** the sum of the logged values since the start (abstain: clean days) */
  total: number
  /** % of the scheduled days done in the cycle, or null for a habit judged on its week */
  adherence: number | null
  challenge?: { achieved: number; total: number; remaining: number }
  /** completion of the last 8 periods, %, oldest first */
  last8: number[]
}

const ALL = [0, 1, 2, 3, 4, 5, 6]

/** The words of the week grid rows: mock.ts HABIT_SHORT (shared with the gallery). */
const SHORT = HABIT_SHORT

/** The last 8 days of a daily habit, from its log (src/data/habits.ts, features round): the 7 days
 *  before today, then today as it stands at midday (the card replaces it with the live value). */
function last8OfLog(h: Habit, s?: HabitsState): number[] {
  const t = HABIT_TODAY.day[h.code]
  const todayPct = !t ? 0 : t.state === 'done' || t.state === 'pending' ? 100 : h.target ? Math.round((t.value / h.target) * 100) : 0
  const prev = ['2026-11-08', ...WEEK_DAYS.slice(0, 6).map((d) => d.iso)]
  return [...prev.map((iso) => dayPct(h.code, iso, s)), Math.min(100, todayPct)]
}

/** (Task 5) The three figures that follow the log, read from the LIVE log state, so a back-filled day
 *  changes them with the streak (hb-store's extraOf calls it). A habit whose adherence is overridden to
 *  null (judged on its week: english-talk) keeps null. */
export function liveFigures(h: Habit, s: HabitsState): Pick<HabitExtra, 'total' | 'adherence' | 'last8'> {
  const nullAdherence = OVERRIDES[h.code] && 'adherence' in OVERRIDES[h.code] && OVERRIDES[h.code].adherence === null
  return {
    total: totalOf(h.code, s),
    // today counts once logged, exactly as the «الدورة» rate of «الأنماط» (one function, one number)
    adherence: nullAdherence ? null : rateOf(h.code, 'cycle', s, getStore().habitToday[h.code]).pct,
    last8: h.period === 'day' ? last8OfLog(h, s) : last8Of(h),
  }
}

/** Deterministic completion of the last 8 periods from the habit's strength (weekly habits). */
function last8Of(h: Habit): number[] {
  let s = h.code.length * 7 + h.strength
  const out: number[] = []
  for (let i = 0; i < 8; i++) {
    s = (s * 37 + 11) % 101
    const v = Math.round(Math.max(0, Math.min(100, h.strength - 18 + (s % 36) + i * 2)))
    out.push(i === 7 ? Math.min(100, Math.round(h.strength * 0.9)) : v)
  }
  return out
}


const OVERRIDES: Record<string, Partial<HabitExtra>> = {
  water: { reminders: [{ time: '06:00', days: ALL }] },
  meditate: { challenge: { achieved: 13, total: 66, remaining: 50 }, endIso: '2027-01-04', reminders: [{ time: '07:00', days: ALL }] },
  'morning-journal': { system: true, reminders: [{ time: '07:30', days: ALL }] },
  'evening-journal': { system: true, reminders: [{ time: '21:00', days: ALL }] },
  'read-20': { reminders: [{ time: '13:00', days: ALL }, { time: '21:30', days: [0, 1, 2, 3, 4] }] },
  'walk-30': { everyN: 2, reminders: [{ time: '17:30', days: ALL }] },
  'english-talk': { adherence: null, reminders: [{ time: '18:00', days: [0, 2, 4] }] },
  'english-min': { reminders: [{ time: '17:00', days: ALL }] },
  'no-soda': { reminders: [] },
  'sleep-12': { reminders: [{ time: '23:00', days: ALL }] },
  'cold-shower': { endIso: '2026-11-07', reminders: [] },
}

export const HABIT_EXTRA: Record<string, HabitExtra> = Object.fromEntries(
  [...HABITS, ...ARCHIVED_HABITS].map((h) => [
    h.code,
    {
      short: SHORT[h.code] ?? h.title.split(' ')[0],
      reminders: [],
      startIso: h.createdIso,
      endIso: null,
      // (features round) the total, the cycle's adherence and the last 8 days come from the habit's log
      total: totalOf(h.code),
      adherence: rateOf(h.code, 'cycle').pct,
      last8: h.period === 'day' ? last8OfLog(h) : last8Of(h),
      ...OVERRIDES[h.code],
    } satisfies HabitExtra,
  ]),
)

/** The week before the current one, from the same habit (done stays done, today becomes a day). */
export function prevWeekString(h: Habit): string {
  const flip: Record<string, string> = { '1': '1', '0': '0', '-': '-', p: '1', t: '1', s: '0' }
  const w = h.week.split('').map((c) => flip[c] ?? '0')
  // shift by two days so the week reads differently, keeping «-» where the habit is not scheduled
  return w.map((c, i) => (c === '-' ? '-' : w[(i + 2) % 7] === '-' ? '1' : w[(i + 2) % 7])).join('')
}

export const PREV_WEEK_DAYS = [2, 3, 4, 5, 6, 7, 8]
export const PREV_WEEK_STATS = { rate: 81, logs: 34, bestStreak: 10, perfectDays: 4 }
/** October 2026: only the 31st is in the cycle, and every habit was done. */
export const OCTOBER_MARKS = [...Array.from({ length: 30 }, () => -1), 2]
export const OCTOBER_STATS = { rate: 100, bestStreak: 1, perfectDays: 1 }

/** «من هدف»: the draft each goal gives the editor (what the server's to-habit would return). */
export interface GoalDraft {
  title: string
  type: 'yesno' | 'count' | 'duration'
  unit: '' | 'session' | 'min' | 'hour'
  target: number
  period: 'day' | 'week' | 'month'
  anchor: 'wake' | 'day' | 'night'
}
const DRAFTS: Record<string, GoalDraft> = {
  'g-o1-1': { title: 'حصة رياضة', type: 'count', unit: 'session', target: 3, period: 'week', anchor: 'day' },
  'g-o2-1': { title: 'إطفاء الشاشات 11:30 مساءً', type: 'yesno', unit: '', target: 1, period: 'day', anchor: 'night' },
  'g-o3-1': { title: 'درس من المستوى الرابع', type: 'duration', unit: 'min', target: 90, period: 'week', anchor: 'day' },
  'g-o4-1': { title: 'جلسة دراسة لدورة تحليل البيانات', type: 'duration', unit: 'min', target: 120, period: 'week', anchor: 'day' },
  'g-o5-1': { title: 'قراءة 20 صفحة', type: 'yesno', unit: '', target: 5, period: 'week', anchor: 'night' },
}
export function draftFor(ref: string): GoalDraft {
  const g = GOALS.find((x) => x.ref === ref)
  return DRAFTS[ref] ?? { title: g ? `خطوة نحو: ${g.title}` : 'عادة من هدف', type: 'count', unit: '', target: 3, period: 'week', anchor: 'day' }
}

/** The goal picker: each outcome by its first open goal; an outcome not started yet cannot be picked. */
export const GOAL_CHOICES = OUTCOMES.map((o) => {
  const goal = GOALS.find((x) => x.outcome === o.code)
  return { code: o.code, title: o.title, goalRef: o.status === 'not-started' ? null : goal?.ref ?? null, goalTitle: goal?.title ?? '', note: o.statusNote }
})
