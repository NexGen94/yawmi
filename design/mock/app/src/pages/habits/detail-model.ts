/* The figures of the habit detail's new cards (Task 5, N2), read from the ONE live log
   (src/data/habits.ts): the window of a rate and its counts, the previous window for the change, the
   series of «آخر الفترات» (days, weeks, months) with the average value, and the target sentence.
   Every window agrees with rateOf(): the last 7 or 30 days or the cycle, ending today, today counted
   only once it is logged. Nothing here keeps its own copy of a number. */
import { hijriSuffix } from '@/lib/hijri'
import { TODAY, type Habit, type HabitToday } from '@/data/mock'
import {
  habitLog, isoOfOrd, isScheduled, missedWhenEmpty, ordOf, rangeStartOrd, rateOf, startOrdOf, TODAY_ORD,
  todayEntry, windowCounts, type EntryState, type HabitEntry, type HabitsState, type RateRange,
} from '@/data/habits'
import { countWord, MONTHS, WEEKDAYS } from '@/ui/words'

// the day arithmetic is the log's own (src/data/habits.ts), never a copy
export { isoOfOrd, ordOf, TODAY_ORD }
const startOrd = startOrdOf
const DAY_MS = 86_400_000
export const weekdayOf = (iso: string) => new Date(ordOf(iso) * DAY_MS).getUTCDay()
/** «الخميس 12 نوفمبر» */
export const dayWithName = (iso: string) => `${WEEKDAYS[weekdayOf(iso)]} ${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}${hijriSuffix(iso)}`

/** The log as a list (newest first), with a daily habit's scheduled days that have no entry shown as
 *  «فائتة» (a removed day reads missed again), and today's entry on top when there is one. */
export function logRows(h: Habit, s: HabitsState, t: HabitToday | undefined): HabitEntry[] {
  const log = habitLog(h.code, s)
  const by = new Map(log.map((e) => [e.iso, e]))
  const out: HabitEntry[] = []
  const te = todayEntry(h.code, t, s)
  if (te) out.push(te)
  if (!missedWhenEmpty(h)) return [...out, ...log]
  for (let o = TODAY_ORD - 1; o >= startOrd(h); o--) {
    const iso = isoOfOrd(o)
    const e = by.get(iso)
    if (e) out.push(e)
    else if (isScheduled(h, iso)) out.push({ habit: h.code, iso, state: 'missed' })
  }
  return out
}

/* ---------- a rate's window, its counts, and the window before it ---------- */
export interface WindowStats {
  pct: number | null
  done: number
  due: number
  counts: Record<EntryState, number>
  /** the change from the previous window of the same length, in points (null: no previous window) */
  delta: number | null
}
const countWindow = (h: Habit, from: number, to: number, s: HabitsState) => windowCounts(h, from, to, s)
/** The counts of every past day since the start (the totals card's line; today is in «اليوم»). */
export const allCounts = (h: Habit, s: HabitsState, range?: RateRange) => countWindow(h, range ? rangeStartOrd(h, range) : startOrd(h), TODAY_ORD - 1, s).counts
export function windowStats(h: Habit, range: RateRange, s: HabitsState, t: HabitToday | undefined): WindowStats {
  const r = rateOf(h, range, s, t)
  const from = rangeStartOrd(h, range)
  const { counts } = countWindow(h, from, TODAY_ORD - 1, s)
  const te = todayEntry(h.code, t, s)
  if (te && te.state !== 'partial' && te.state !== 'missed') counts[te.state]++
  let delta: number | null = null
  if (range !== 'cycle' && r.pct != null) {
    const prev = countWindow(h, from - range, from - 1, s)
    // a previous window that starts before the habit is not compared
    if (prev.due > 0 && from - range >= startOrd(h)) {
      delta = r.pct - Math.round((prev.done / prev.due) * 100)
    }
  }
  return { ...r, counts, delta }
}

/* ---------- «آخر الفترات»: days, weeks, months ---------- */
export type PeriodView = 'days' | 'weeks' | 'months'
export interface PeriodSeries {
  /** in the habit's unit for a count/duration habit, % otherwise; null = before the start */
  values: (number | null)[]
  labels: string[]
  /** the target line in the same unit (count/duration only) */
  target: number | null
  /** the unit of the values: the habit's unit, or '%' */
  unit: string
  /** the average over the periods that have data */
  avg: number | null
  /** «يومياً»، «في الأسبوع»، «في الشهر» */
  per: string
}
const valued = (h: Habit) => h.kind === 'count' || h.kind === 'duration'
/** One day's value (the habit's unit) or % (yes/no, abstain). */
function dayValue(h: Habit, e: HabitEntry | undefined | null): number {
  if (!e) return 0
  if (h.kind === 'abstain') return e.state === 'slip' ? 0 : 100
  if (valued(h)) return e.state === 'done' ? Math.max(e.value ?? h.target, h.period === 'day' ? h.target : 1) : e.state === 'partial' ? e.value ?? 0 : 0
  return e.state === 'done' ? 100 : 0
}
const round1 = (n: number) => Math.round(n * 10) / 10
/** The live value of today (the card's ring): the store's row, not the morning's mock. */
function todayValue(h: Habit, t: HabitToday | undefined, s: HabitsState): number {
  const te = todayEntry(h.code, t, s)
  if (h.kind === 'abstain') return te?.state === 'slip' ? 0 : 100
  if (!te) return 0
  if (valued(h)) return te.state === 'done' ? Math.max(te.value ?? 0, h.period === 'day' ? h.target : 1) : te.value ?? 0
  return te.state === 'done' ? 100 : 0
}

export function periodSeries(h: Habit, view: PeriodView, s: HabitsState, t: HabitToday | undefined): PeriodSeries {
  const by = new Map(habitLog(h.code, s).map((e) => [e.iso, e]))
  const start = startOrd(h)
  const weekly = h.period !== 'day'
  const unit = valued(h) ? h.unit : '%'
  const values: (number | null)[] = []
  const labels: string[] = []
  // a weekly habit's value is the sessions of the period (its target is per week); a daily habit's is
  // the average per scheduled day (its target is per day); yes/no and abstain: % of the days
  const te = todayEntry(h.code, t, s)
  const agg = (from: number, to: number): number | null => {
    if (to < start) return null
    if (weekly && valued(h)) {
      // the sessions of the period
      let n = 0
      for (let o = Math.max(from, start); o <= to; o++) {
        if (o === TODAY_ORD) n += te?.state === 'done' ? 1 : 0
        else if (by.get(isoOfOrd(o))?.state === 'done') n += by.get(isoOfOrd(o))?.value ?? 1
      }
      return n
    }
    let sum = 0, n = 0
    for (let o = Math.max(from, start); o <= to; o++) {
      const iso = isoOfOrd(o)
      if (!isScheduled(h, iso)) continue
      if (o === TODAY_ORD) {
        // today counts once logged (an abstain day is clean until a slip)
        if ((!te && h.kind !== 'abstain') || te?.state === 'skipped' || te?.state === 'vacation') continue
        sum += todayValue(h, t, s); n++
        continue
      }
      const e = by.get(iso)
      if (e?.state === 'skipped' || e?.state === 'vacation' || (!e && !missedWhenEmpty(h))) continue
      sum += dayValue(h, e); n++
    }
    return n ? round1(sum / n) : null
  }
  if (view === 'days') {
    for (let i = 7; i >= 0; i--) {
      const o = TODAY_ORD - i
      const iso = isoOfOrd(o)
      labels.push(i === 0 ? 'اليوم' : String(+iso.slice(8, 10)))
      if (o < start) { values.push(null); continue }
      if (i === 0) values.push(todayValue(h, t, s))
      else {
        const e = by.get(iso)
        values.push(!isScheduled(h, iso) || e?.state === 'skipped' || e?.state === 'vacation' ? null : dayValue(h, e))
      }
    }
  } else if (view === 'weeks') {
    // weeks start on Sunday; the current one is partial
    const thisSun = TODAY_ORD - weekdayOf(TODAY.iso)
    for (let i = 7; i >= 0; i--) {
      const from = thisSun - i * 7
      values.push(agg(from, Math.min(from + 6, TODAY_ORD)))
      labels.push(i === 0 ? 'الحالي' : String(+isoOfOrd(from).slice(8, 10)))
    }
  } else {
    // the months the log reaches (60 days: September to November)
    for (const m of [9, 10, 11]) {
      const from = ordOf(`2026-${String(m).padStart(2, '0')}-01`)
      const to = Math.min(ordOf(`2026-${String(m + 1).padStart(2, '0')}-01`) - 1, TODAY_ORD)
      const v = agg(from, to)
      // a weekly habit's month: sessions per week in that month, so the weekly target line holds
      values.push(v != null && weekly && valued(h) ? round1(v / ((to - Math.max(from, start) + 1) / 7)) : v)
      labels.push(MONTHS[m - 1])
    }
  }
  const have = values.filter((v): v is number => v != null)
  return {
    values, labels, unit,
    target: valued(h) ? h.target : null,
    avg: have.length ? round1(have.reduce((a, b) => a + b, 0) / have.length) : null,
    per: weekly ? 'في الأسبوع' : view === 'days' ? 'في اليوم' : 'في اليوم المجدول',
  }
}

/* ---------- «الخطة»: the target as one sentence ---------- */
/** «30 دقيقة يومياً»، «3 جلسات في الأسبوع»، «مرة واحدة يومياً»، «بلا مشروبات غازية: نظيف كل يوم». */
export function targetSentence(h: Habit): string {
  if (h.kind === 'abstain') return `${h.title}: نظيف كل يوم`
  const per = h.period === 'week' ? 'في الأسبوع' : h.period === 'month' ? 'في الشهر' : /كل يومين/.test(h.schedule) ? 'كل يومين' : 'يومياً'
  return `${countWord(h.target, h.unit)} ${per}`
}

/* ---------- a week-judged habit: the weeks that reached the target ---------- */
/** The weeks of a range whose sessions reached the weekly target (Sunday-start weeks; the current one
 *  is running and counts once reached). 7 days → this week; 30 days → the last 5 weeks; the cycle →
 *  every week that holds a day of it. Read from periodSeries('weeks'), the chart's own numbers. */
export function weeksReached(h: Habit, range: RateRange, s: HabitsState, t: HabitToday | undefined): { reached: number; weeks: number } {
  const ser = periodSeries(h, 'weeks', s, t)
  const thisSun = TODAY_ORD - weekdayOf(TODAY.iso)
  const firstCycleSun = (o: number) => o + 6 >= rangeStartOrd(h, 'cycle')
  const idx = ser.values.map((_, i) => ({ v: ser.values[i], sun: thisSun - (ser.values.length - 1 - i) * 7 }))
  const inRange = idx.filter((w, i) => w.v != null && (range === 7 ? i === idx.length - 1 : range === 30 ? i >= idx.length - 5 : firstCycleSun(w.sun)))
  return { reached: inRange.filter((w) => (w.v ?? 0) >= h.target).length, weeks: inRange.length }
}
