/* The live habit list and each habit's log, ONE source for every page (features round, 2026-11-15).
   - The list: mock.ts HABITS with the editor's edits, then the habits created in the editor. The home
     page, the habits pages, the goal page, the quick log and the link store read it here, so a habit
     created «من هذا الهدف» shows under that goal at once (the static-HABITS defect of the research,
     habits-tasks-goals.md §1.2).
   - The log: a HabitEntry for every scheduled day of the last 60 days (from the habit's start), seeded
     deterministically so it agrees with the week strings (the last six days are read from them), the
     streaks (`streak` = the run through yesterday, `bestStreak` = the longest run) and the percentages
     (adherence, the last 8 days and the totals of the habits pages are derived from it). TODAY is never
     in the log: it is the shared store's `habitToday`, turned into an entry by `todayEntry()`.
   - Back-filling: an entry for one of the last 7 days (R10) can be added or changed, and a note can be
     attached to any day up to today.
   Not persisted, like the rest of the mock. */
import { useSyncExternalStore } from 'react'
import { ARCHIVED_HABITS, HABITS, TODAY, type Habit, type HabitToday } from './mock'
import { actions, registerHabitLookup } from './store'
import { MONTHS } from '@/ui/words'
import { hijriSuffix } from '@/lib/hijri'

/* ---------- types ---------- */
/** The state of one logged day. `partial`: part of the target (count/duration) · `slip`: an abstain
 *  habit's slip · `missed`: a scheduled day left without a log · `skipped` and `vacation` do not count
 *  and do not break a streak. */
export type EntryState = 'done' | 'partial' | 'skipped' | 'vacation' | 'missed' | 'slip'
export interface HabitEntry {
  habit: string
  /** the day, «2026-11-12» */
  iso: string
  state: EntryState
  /** count/duration habits, in the habit's unit */
  value?: number
  /** ≤ 300 characters */
  note?: string
  /** «HH:mm», 24 h, optional */
  at?: string
  /** today only: ticked offline, waiting to be sent */
  pending?: boolean
}
/** The words of each state (the log, the entry sheet, the calendar). */
export const ENTRY_WORD: Record<EntryState, string> = {
  done: 'منجزة', partial: 'جزء من الهدف', skipped: 'متخطاة', vacation: 'يوم راحة', missed: 'لم تُسجَّل', slip: 'انزلاق',
}
/** Back-filling reaches the last 7 days, never today or the future (R10). */
export const BACKFILL_DAYS = 7
/** The history window of the seed. */
export const HISTORY_DAYS = 60
/** A note is at most this long. */
export const NOTE_MAX = 300

/* ---------- days ---------- */
const DAY_MS = 86_400_000
/** (Task 5) the day arithmetic and windows below are exported so the habit detail reads the same
 *  ones instead of copies: ordOf, isoOfOrd, TODAY_ORD, CYCLE_START_ORD, startOrdOf, missedWhenEmpty,
 *  windowCounts. */
export const ordOf = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS)
export const isoOfOrd = (o: number) => {
  const d = new Date(o * DAY_MS)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}
export const TODAY_ORD = ordOf(TODAY.iso)
/** The cycle starts 31 October 2026 (PLAN.start). */
export const CYCLE_START_ORD = ordOf(TODAY.cycle.startIso)
/** «2026-11-12» → «12 نوفمبر» (the year when it is not 2026). */
export function entryDay(iso: string): string {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10)
  return (y === 2026 ? `${d} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]} ${y}`) + hijriSuffix(iso)
}
/** Today minus n days, as ISO. */
export const daysAgo = (n: number) => isoOfOrd(TODAY_ORD - n)

/** The first day of a habit's log: its start, at most 60 days back. */
export const startOrdOf = (h: Habit) => Math.max(ordOf(h.createdIso), TODAY_ORD - HISTORY_DAYS)
/** The last day a habit can be logged: today, or the day before an archived habit stopped (the
 *  archived «حمّام بارد» ended 7 November). */
const ARCHIVED_END_ORD = ordOf('2026-11-06')
const endOrdOf = (h: Habit) => (h.archived ? ARCHIVED_END_ORD : TODAY_ORD)
/** The days a daily habit is due: every day, or every N days on today's parity when its schedule
 *  says so («كل يومين»، «كل 3 أيام»). A weekly or monthly habit is judged on its period, so any day of
 *  it can be logged (review round 1: the week string's «-» no longer decides the schedule). */
function everyNOf(h: Habit): number {
  if (h.period !== 'day') return 1
  if (/كل يومين/.test(h.schedule)) return 2
  const m = /كل (\d+) (?:أيام|يوماً)/.exec(h.schedule)
  return m ? Math.max(1, +m[1]) : 1
}
/** The days the SEED logs: the week string's pattern («-» = no session that day), so the seeded
 *  entries of the weekly habit and of «كل يومين» stay where the week strings and streaks put them. */
const seedEveryNOf = (h: Habit) => (h.week.includes('-') && !h.archived ? 2 : 1)
export function isScheduled(h: Habit, iso: string): boolean {
  const o = ordOf(iso)
  if (o < startOrdOf(h) || o > endOrdOf(h)) return false
  return (TODAY_ORD - o) % everyNOf(h) === 0
}
/** A day with no entry counts as missed only for a daily habit; for a weekly one it is just a day
 *  without a session. */
export const missedWhenEmpty = (h: Habit) => h.period === 'day'

/* ---------- the seed ---------- */
/** A small deterministic generator per habit (same numbers on every load). */
function rng(seed: string) {
  let s = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 233280, 17)
  return () => ((s = (s * 9301 + 49297) % 233280), s / 233280)
}
const TIME_BASE: Record<Habit['group'], number> = { wake: 6 * 60, day: 12 * 60 + 30, night: 21 * 60 }
const NOTES_DONE = ['بعد المشي مباشرة', 'أسهل من أمس', 'في المكتب قبل الاجتماع', 'مع كوب قهوة هادئ', 'بعد الغداء بقليل']
const NOTES_MISS = ['يوم مزدحم', 'سفر قصير', 'نوم متأخر', 'بلا تذكير هذا اليوم']
const NOTES_SKIP = ['زيارة عائلية', 'يوم راحة مخطط']

function seedOf(h: Habit): HabitEntry[] {
  const rnd = rng(h.code)
  const days: number[] = []
  const end = Math.min(TODAY_ORD - 1, endOrdOf(h))
  for (let o = startOrdOf(h); o <= end; o++) if ((TODAY_ORD - o) % seedEveryNOf(h) === 0) days.push(o)
  const st: EntryState[] = new Array(days.length)
  const brk: EntryState = h.kind === 'abstain' ? 'slip' : 'missed'
  // 1. the last six days come from the week string (oldest first; «1» and «p» done, «0» missed, «s» skipped)
  const firstWeek = TODAY_ORD - 6
  let k = days.length
  days.forEach((o, i) => {
    if (o < firstWeek) return
    if (i < k) k = i
    const c = h.week[o - firstWeek]
    st[i] = c === '1' || c === 'p' ? 'done' : c === 's' ? 'skipped' : brk
  })
  // 2. the older days are chosen so the streak and the best run come out as stored
  let p = 0
  for (let i = k; i < days.length && st[i] === 'done'; i++) p++
  const allDone = k < days.length && p === days.length - k
  let cursor = k - 1 // the last older index still free
  const run = (n: number) => { for (let j = 0; j < n && cursor >= 0; j++) st[cursor--] = 'done' }
  const stop = () => { if (cursor >= 0) st[cursor--] = brk }
  if (h.period === 'week') {
    for (let i = 0; i < k; i++) st[i] = i % 4 === 2 ? 'missed' : 'done'
    cursor = -1
  } else if (allDone) {
    run(Math.max(0, h.streak - p))
    stop()
    if (h.bestStreak > h.streak) { run(h.bestStreak); stop() }
  } else {
    run(Math.max(0, h.bestStreak - p))
    stop()
  }
  // 3. what is left: short runs (under the best) broken by a miss, a skip or a holiday now and then
  const maxRun = Math.max(1, Math.min(h.bestStreak - 1, 2 + Math.round(h.strength / 18)))
  let i = 0
  while (i <= cursor) {
    const len = 1 + Math.floor(rnd() * maxRun)
    for (let j = 0; j < len && i <= cursor; j++) st[i++] = 'done'
    if (i <= cursor) st[i++] = h.kind !== 'abstain' && h.kind !== 'boolean' && h.target > 1 && rnd() < 0.4 ? 'partial' : brk
    const r = rnd()
    if (i <= cursor && r < 0.12) st[i++] = 'skipped'
    else if (i <= cursor && r < 0.17) st[i++] = 'vacation'
    else if (i <= cursor && rnd() > h.strength / 100 + 0.25) st[i++] = brk
  }
  // 4. values, times and a few notes
  return days.map((o, idx) => {
    const state = st[idx] ?? brk
    const e: HabitEntry = { habit: h.code, iso: isoOfOrd(o), state }
    const recent = TODAY_ORD - o <= 30
    if (state === 'done' || state === 'partial') {
      if (h.kind === 'count' || h.kind === 'duration') {
        if (state === 'done') e.value = h.period === 'week' ? 1 : h.target
        else {
          const step = h.step ?? 1
          e.value = Math.max(step, Math.min(h.target - step, Math.round((h.target * (0.3 + rnd() * 0.4)) / step) * step))
        }
      } else if (h.kind === 'boolean') e.value = 1
      if (h.kind !== 'abstain') {
        const m = TIME_BASE[h.group] + Math.floor(rnd() * 100)
        e.at = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      }
      if (recent && rnd() < 0.1) e.note = NOTES_DONE[Math.floor(rnd() * NOTES_DONE.length)]
    } else if ((state === 'missed' || state === 'slip') && recent && rnd() < 0.3) {
      e.note = NOTES_MISS[Math.floor(rnd() * NOTES_MISS.length)]
    } else if (state === 'skipped' && rnd() < 0.5) {
      e.note = NOTES_SKIP[Math.floor(rnd() * NOTES_SKIP.length)]
    }
    return e
  })
}

/** Notes fixed on a few days (the random ones are rare): the habit the guides open first shows «the log
 *  with its notes» at once, the missed 12 November included (06-review ص13). */
const FIXED_NOTES: Record<string, Record<string, string>> = {
  'english-min': { '2026-11-14': 'درس الاستماع كاملاً', '2026-11-12': 'يوم مزدحم، والدرس انتقل إلى الغد' },
}
const withFixedNotes = (h: Habit, log: HabitEntry[]) => log.map((e) => (FIXED_NOTES[h.code]?.[e.iso] ? { ...e, note: FIXED_NOTES[h.code][e.iso] } : e))

/** The seeded log of every habit in mock.ts (and the archived one), oldest first. */
export const HABIT_LOG_SEED: Record<string, HabitEntry[]> = Object.fromEntries([...HABITS, ...ARCHIVED_HABITS].map((h) => [h.code, withFixedNotes(h, seedOf(h))]))

/* ---------- the store ---------- */
export interface HabitsState {
  /** edited fields of a habit from mock.ts, by code (the editor) */
  edits: Record<string, Partial<Habit>>
  /** habits created in the editor, newest last */
  created: Habit[]
  /** past-day entries added or changed here, by `${code}|${iso}`; null = the day's entry was removed */
  entryEdits: Record<string, HabitEntry | null>
  /** notes by `${code}|${iso}` (today's too); '' = the note was cleared */
  notes: Record<string, string>
}

let state: HabitsState = { edits: {}, created: [], entryEdits: {}, notes: {} }
const listeners = new Set<() => void>()
function set(patch: Partial<HabitsState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l) }
export const getHabits = () => state
/** Read a slice of the live habits state. The selector must return a stable value (a field, or a
 *  selector of this file, which caches per state). */
export function useHabits<T>(select: (s: HabitsState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state))
}

const key = (code: string, iso: string) => `${code}|${iso}`

/* ---------- the list ---------- */
let listCache: { s: HabitsState | null; live: Habit[]; all: Habit[] } = { s: null, live: [], all: [] }
function lists(s: HabitsState) {
  if (listCache.s === s) return listCache
  const base = [...HABITS.map((h) => ({ ...h, ...s.edits[h.code] })), ...s.created]
  // the streaks follow the log (a back-filled day changes them everywhere)
  const live = base.map((h) => (h.period === 'day' && (HABIT_LOG_SEED[h.code] || s.created.includes(h)) ? { ...h, streak: streakOf(h, s), bestStreak: Math.max(bestStreakOf(h, s), streakOf(h, s)) } : h))
  listCache = { s, live, all: [...live, ...ARCHIVED_HABITS] }
  return listCache
}
/** Every habit in use now: mock.ts with the edits, then the created ones (no archived). Stable per state. */
export const liveHabits = (s: HabitsState = state): Habit[] => lists(s).live
/** The live habits and the archived ones (the habits page filters). Stable per state. */
export const allHabits = (s: HabitsState = state): Habit[] => lists(s).all
export const findHabit = (code: string, s: HabitsState = state): Habit | undefined => lists(s).all.find((h) => h.code === code)
export const isCreatedHabit = (code: string, s: HabitsState = state) => s.created.some((h) => h.code === code)
/** The live list as a hook (re-renders when a habit is created or edited, or a day is back-filled). */
export const useLiveHabits = () => useHabits(liveHabits)

// the shared store logs a created habit by its code without being handed the habit
registerHabitLookup((code) => findHabit(code))

/* ---------- the log ---------- */
let logCache = new WeakMap<HabitsState, Map<string, HabitEntry[]>>()
/** A habit's past entries, NEWEST first (never today: see todayEntry). Stable per state. */
export function habitLog(code: string, s: HabitsState = state): HabitEntry[] {
  let m = logCache.get(s)
  if (!m) { m = new Map(); logCache.set(s, m) }
  const hit = m.get(code)
  if (hit) return hit
  const by = new Map<string, HabitEntry>()
  for (const e of HABIT_LOG_SEED[code] ?? []) by.set(e.iso, e)
  const prefix = `${code}|`
  for (const [k, v] of Object.entries(s.entryEdits)) {
    if (!k.startsWith(prefix)) continue
    const iso = k.slice(prefix.length)
    if (v) by.set(iso, v)
    else by.delete(iso)
  }
  for (const [k, n] of Object.entries(s.notes)) {
    if (!k.startsWith(prefix)) continue
    const iso = k.slice(prefix.length)
    const e = by.get(iso)
    if (e) by.set(iso, { ...e, note: n || undefined })
  }
  const out = [...by.values()].filter((e) => e.iso < TODAY.iso).sort((a, b) => b.iso.localeCompare(a.iso))
  m.set(code, out)
  return out
}
/** One day's entry (past days only), or undefined. */
export const entryOn = (code: string, iso: string, s: HabitsState = state) => habitLog(code, s).find((e) => e.iso === iso)

/** «6:10» (the store's clock word, 12 h) → «06:10»; the group tells the afternoon. */
function at24(at: string | undefined, h: Habit | undefined): string | undefined {
  const m = at && /^(\d{1,2}):(\d{2})$/.exec(at)
  if (!m) return undefined
  let hh = +m[1]
  if (h?.group === 'night' && hh < 12) hh += 12
  else if (h?.group === 'day' && hh < 7) hh += 12
  return `${String(hh).padStart(2, '0')}:${m[2]}`
}
/** Today's row of the store as an entry (null when nothing is logged yet). The note attached today
 *  is kept here. */
export function todayEntry(code: string, t: HabitToday | undefined, s: HabitsState = state): HabitEntry | null {
  const h = findHabit(code, s)
  const note = s.notes[key(code, TODAY.iso)] || undefined
  if (!t) return note ? { habit: code, iso: TODAY.iso, state: 'missed', note } : null
  const base = { habit: code, iso: TODAY.iso, value: t.value || undefined, at: at24(t.at, h), note }
  if (t.slipped) return { ...base, state: 'slip' }
  if (t.state === 'done' || t.state === 'pending') return { ...base, state: 'done', pending: t.state === 'pending' || undefined }
  if (t.state === 'skipped' || t.state === 'vacation') return { ...base, state: t.state }
  if (t.value > 0) return { ...base, state: 'partial' }
  return note ? { ...base, state: 'missed' } : null
}

/* ---------- derived figures: streaks, rates, weekdays, counts ---------- */
function habitOf(h: Habit | string, s: HabitsState): Habit | undefined {
  if (typeof h !== 'string') return h
  // the base record, not the live one, so a streak is never computed from itself
  return HABITS.find((x) => x.code === h) ?? s.created.find((x) => x.code === h) ?? ARCHIVED_HABITS.find((x) => x.code === h)
}
const counts = (e: HabitEntry | undefined) => e?.state === 'done'
const neutral = (e: HabitEntry | undefined) => e?.state === 'skipped' || e?.state === 'vacation'

/** The current streak: done days back from yesterday (a skip or a holiday neither counts nor breaks),
 *  plus today when `today` is passed and done. A weekly habit keeps its stored streak in weeks.
 *  ONE RULE for every streak on screen (contract §12.2): pass today's store row, `streakOf(h, s,
 *  habitToday[h.code])`, so today counts once it is done, as `rateOf` counts it once logged. The live
 *  list's `h.streak` is the run through yesterday (the seed's input), never a figure to show. */
export function streakOf(habit: Habit | string, s: HabitsState = state, today?: HabitToday): number {
  const h = habitOf(habit, s)
  if (!h) return 0
  if (h.period !== 'day' || h.archived) return h.streak
  const te = today ? todayEntry(h.code, today, s) : null
  if (te?.state === 'slip') return 0
  const by = new Map(habitLog(h.code, s).map((e) => [e.iso, e]))
  let n = te?.state === 'done' ? 1 : 0
  for (let o = TODAY_ORD - 1; o >= startOrdOf(h); o--) {
    const iso = isoOfOrd(o)
    if (!isScheduled(h, iso)) continue
    const e = by.get(iso)
    if (counts(e)) n++
    else if (neutral(e)) continue
    else break
  }
  return n
}
/** The longest run in the log (and today, when passed and done). */
export function bestStreakOf(habit: Habit | string, s: HabitsState = state, today?: HabitToday): number {
  const h = habitOf(habit, s)
  if (!h) return 0
  if (h.period !== 'day') return h.bestStreak
  const by = new Map(habitLog(h.code, s).map((e) => [e.iso, e]))
  let best = 0, cur = 0
  for (let o = startOrdOf(h); o < TODAY_ORD; o++) {
    const iso = isoOfOrd(o)
    if (!isScheduled(h, iso)) continue
    const e = by.get(iso)
    if (counts(e)) best = Math.max(best, ++cur)
    else if (!neutral(e)) cur = 0
  }
  if (today && todayEntry(h.code, today, s)?.state === 'done') best = Math.max(best, cur + 1)
  return best
}

export type RateRange = 7 | 30 | 'cycle'
export interface Rate {
  /** done ÷ due, in % (null when nothing was due) */
  pct: number | null
  done: number
  /** scheduled days that count (skipped and holiday days are left out) */
  due: number
}
/** (Task 5) The past days of a window [from, to] (ordinals, clamped to the habit's start): how many of
 *  each state (a daily habit's scheduled day with no entry is «missed»), and done ÷ due as rateOf counts
 *  them (skipped and holiday days are left out). The one loop behind rateOf and the detail's counts. */
export function windowCounts(habit: Habit | string, from: number, to: number, s: HabitsState = state): { counts: Record<EntryState, number>; done: number; due: number } {
  const tally: Record<EntryState, number> = { done: 0, partial: 0, skipped: 0, vacation: 0, missed: 0, slip: 0 }
  const h = habitOf(habit, s)
  if (!h) return { counts: tally, done: 0, due: 0 }
  const by = new Map(habitLog(h.code, s).map((e) => [e.iso, e]))
  let done = 0, due = 0
  for (let o = Math.max(from, startOrdOf(h)); o <= Math.min(to, TODAY_ORD - 1); o++) {
    const iso = isoOfOrd(o)
    if (!isScheduled(h, iso)) continue
    const e = by.get(iso)
    if (!e && !missedWhenEmpty(h)) continue
    tally[e?.state ?? 'missed']++
    if (neutral(e)) continue
    due++
    if (counts(e)) done++
  }
  return { counts: tally, done, due }
}
/** The first day of a rate's window. */
export const rangeStartOrd = (h: Habit, range: RateRange) => (range === 'cycle' ? Math.max(CYCLE_START_ORD, startOrdOf(h)) : Math.max(startOrdOf(h), TODAY_ORD - range + 1))
/** The completion rate over the last 7 or 30 days, or the cycle (from 31 October), ending today.
 *  Today counts only once it is logged. An abstain habit: clean days ÷ days. */
export function rateOf(habit: Habit | string, range: RateRange, s: HabitsState = state, today?: HabitToday): Rate {
  const h = habitOf(habit, s)
  if (!h) return { pct: null, done: 0, due: 0 }
  let { done, due } = windowCounts(h, rangeStartOrd(h, range), TODAY_ORD - 1, s)
  const te = today ? todayEntry(h.code, today, s) : null
  if (te && te.state !== 'skipped' && te.state !== 'vacation' && te.state !== 'partial' && te.state !== 'missed') { due++; if (te.state === 'done') done++ }
  return { pct: due ? Math.round((done / due) * 100) : null, done, due }
}
/** The rate of each weekday over the log (index 0 = Sunday … 6 = Saturday), % or null. */
export function weekdayRates(habit: Habit | string, s: HabitsState = state): (number | null)[] {
  const h = habitOf(habit, s)
  const done = Array(7).fill(0), due = Array(7).fill(0)
  if (!h) return Array(7).fill(null)
  for (const e of habitLog(h.code, s)) {
    if (neutral(e)) continue
    const wd = new Date(ordOf(e.iso) * DAY_MS).getUTCDay()
    due[wd]++
    if (counts(e)) done[wd]++
  }
  return due.map((d, i) => (d ? Math.round((done[i] / d) * 100) : null))
}
/** How many past days of each state, over the last `days` days (default the whole log). */
export function entryCounts(habit: Habit | string, s: HabitsState = state, days?: number): Record<EntryState, number> {
  const out: Record<EntryState, number> = { done: 0, partial: 0, skipped: 0, vacation: 0, missed: 0, slip: 0 }
  const h = habitOf(habit, s)
  if (!h) return out
  const from = days ? isoOfOrd(TODAY_ORD - days) : ''
  for (const e of habitLog(h.code, s)) if (e.iso >= from) out[e.state]++
  return out
}
/** The days of one month for one habit's calendar (MonthCalendar marks): 2 done · 1 part · 0 not done
 *  (missed or slip) · -1 not scheduled, before the start, a skip or a holiday. Days up to yesterday; the
 *  calendar draws today and the future itself. */
export function monthMarks(habit: Habit | string, year: number, month: number, s: HabitsState = state): number[] {
  const h = habitOf(habit, s)
  if (!h) return []
  const first = ordOf(`${year}-${String(month).padStart(2, '0')}-01`)
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
  const last = Math.min(TODAY_ORD - 1, ordOf(next) - 1)
  const by = new Map(habitLog(h.code, s).map((e) => [e.iso, e]))
  const out: number[] = []
  for (let o = first; o <= last; o++) {
    const iso = isoOfOrd(o)
    const e = by.get(iso)
    if (!isScheduled(h, iso) || neutral(e) || (!e && !missedWhenEmpty(h))) out.push(-1)
    else if (!e) out.push(0)
    else out.push(e.state === 'done' ? 2 : e.state === 'partial' ? 1 : 0)
  }
  return out
}
/** The sum since the start: values for a count or duration habit, done days for a yes/no habit,
 *  clean days for an abstain habit (today not included). */
export function totalOf(habit: Habit | string, s: HabitsState = state): number {
  const h = habitOf(habit, s)
  if (!h) return 0
  return habitLog(h.code, s).reduce((a, e) => a + (e.state === 'done' || e.state === 'partial' ? (h.kind === 'count' || h.kind === 'duration' ? e.value ?? 0 : e.state === 'done' ? 1 : 0) : 0), 0)
}
/** One past day's completion in % (the periods chart): done 100, part value ÷ target, else 0. */
export function dayPct(habit: Habit | string, iso: string, s: HabitsState = state): number {
  const h = habitOf(habit, s)
  const e = h && entryOn(h.code, iso, s)
  if (!h || !e) return 0
  if (e.state === 'done') return 100
  if (e.state === 'partial' && h.target) return Math.round(((e.value ?? 0) / h.target) * 100)
  return 0
}

/** Whether a past day can be logged or changed here, and if not, the reason said once (a `Why`). */
export function canBackfill(code: string, iso: string, s: HabitsState = state): { ok: boolean; why?: string } {
  const h = findHabit(code, s)
  const o = ordOf(iso)
  if (!h) return { ok: false, why: 'العادة غير موجودة.' }
  if (h.archived) return { ok: false, why: 'مؤرشفة · لا تُسجَّل.' }
  if (o >= TODAY_ORD) return { ok: false, why: o === TODAY_ORD ? 'اليوم يُسجَّل من بطاقة اليوم.' : 'يوم لم يأتِ بعد.' }
  if (TODAY_ORD - o > BACKFILL_DAYS) return { ok: false, why: 'الأيام السبعة الأخيرة فقط.' }
  if (o < startOrdOf(h)) return { ok: false, why: 'قبل بداية العادة.' }
  if (!isScheduled(h, iso)) return { ok: false, why: 'يوم غير مجدول لهذه العادة.' }
  return { ok: true }
}

/* ---------- actions ---------- */
/** What a caller gives for a past day: never the habit, the day or the offline mark (those are set
 *  here or belong to today's store row). */
export interface EntryInput { state: EntryState; value?: number; note?: string; at?: string }
/** Remembers one day's entry edit and note now; the returned function puts back exactly that day. */
function keepDay(k: string): () => void {
  const hadEntry = k in state.entryEdits, entry = state.entryEdits[k]
  const hadNote = k in state.notes, note = state.notes[k]
  return () => {
    const entryEdits = { ...state.entryEdits }
    const notes = { ...state.notes }
    if (hadEntry) entryEdits[k] = entry
    else delete entryEdits[k]
    if (hadNote) notes[k] = note
    else delete notes[k]
    set({ entryEdits, notes })
  }
}
export const habitActions = {
  /** The editor's save: a new habit is added to the list; an edit changes a habit's fields. */
  saveHabit(h: Habit, isNew: boolean) {
    if (isNew) set({ created: [...state.created, h] })
    else if (state.created.some((x) => x.code === h.code)) set({ created: state.created.map((x) => (x.code === h.code ? h : x)) })
    else set({ edits: { ...state.edits, [h.code]: { ...state.edits[h.code], ...h } } })
  },
  /** The cue «بعد…» (empty clears it). */
  setCue(code: string, cue: string) {
    const c = cue.trim() || undefined
    if (state.created.some((x) => x.code === code)) set({ created: state.created.map((x) => (x.code === code ? { ...x, cue: c } : x)) })
    else set({ edits: { ...state.edits, [code]: { ...state.edits[code], cue: c } } })
  },
  /** Adds or changes a past day's entry (the last 7 days only). Returns false (and changes nothing)
   *  when the day cannot be logged (see canBackfill). A note the caller leaves out is kept. One toast
   *  «حُفظ السجل: 12 نوفمبر» whose «تراجع» puts back that one day (review round 1); `text` replaces
   *  the words, `silent` leaves the toast out. */
  setEntry(code: string, iso: string, entry: EntryInput, opts: { text?: string; silent?: boolean } = {}): boolean {
    if (!canBackfill(code, iso).ok) return false
    const k = key(code, iso)
    const existing = entryOn(code, iso)
    const undo = keepDay(k)
    const note = (entry.note ?? existing?.note)?.slice(0, NOTE_MAX) || undefined
    const notes = { ...state.notes }
    delete notes[k]
    const next: HabitEntry = { habit: code, iso, state: entry.state, value: entry.value, at: entry.at, note }
    set({ entryEdits: { ...state.entryEdits, [k]: next }, notes })
    if (!opts.silent) actions.toast(opts.text ?? `حُفظ السجل: ${entryDay(iso)}`, { undo })
    return true
  },
  /** Removes a past day's entry (the last 7 days only): the day reads «فائتة» again. */
  clearEntry(code: string, iso: string, opts: { text?: string; silent?: boolean } = {}): boolean {
    if (!canBackfill(code, iso).ok) return false
    const k = key(code, iso)
    const undo = keepDay(k)
    set({ entryEdits: { ...state.entryEdits, [k]: null } })
    if (!opts.silent) actions.toast(opts.text ?? `أُزيل السجل: ${entryDay(iso)}`, { undo })
    return true
  },
  /** Attaches a note to a day up to today (any day of the log; '' clears it). */
  setNote(code: string, iso: string, note: string, opts: { text?: string; silent?: boolean } = {}): boolean {
    const h = findHabit(code)
    if (!h || iso > TODAY.iso || ordOf(iso) < startOrdOf(h)) return false
    const k = key(code, iso)
    const undo = keepDay(k)
    set({ notes: { ...state.notes, [k]: note.trim().slice(0, NOTE_MAX) } })
    if (!opts.silent) actions.toast(opts.text ?? (note.trim() ? `حُفظت الملاحظة: ${entryDay(iso)}` : `حُذفت الملاحظة: ${entryDay(iso)}`), { undo })
    return true
  },
}
