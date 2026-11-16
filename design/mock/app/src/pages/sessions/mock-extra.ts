/* «الجلسات»: data the pages need that src/data/mock.ts does not hold (or holds differently from the
   real app). Fake and neutral, shaped like mock.ts. Listed in the report so the controller can fold
   it into mock.ts. Sources: web/src/breath/patterns.ts, web/src/focus/calc.ts, web/src/pages/focus/*.
   No prayer times, western digits, no health measures: the test numbers are personal and fake. */
import { BREATH_METHODS, BREATH_SOUND, BREATH_TESTS, FOCUS_TEMPLATES, SETTINGS, type BreathMethod } from '@/data/mock'
import type { TimeOfDay } from '@/mock/state'
import { liveHabits } from '@/data/habits'

/* ---------- التنفّس ---------- */
/* The five fixed methods, the sound, the tests and the weekly target are shared facts, in mock.ts
   (BREATH_METHODS, BREATH_SOUND, BREATH_TESTS, SETTINGS.targets.breathWeeklyMin); these are the names
   this group's pages use for them. Nothing here is a choice: a method's phases and its whole cycles are
   fixed (features round N5, research/breathing.md §4). */
export type BreathPattern = BreathMethod
export const BREATH_PATTERNS: BreathPattern[] = BREATH_METHODS
export const BREATH_SOUND_LABEL = BREATH_SOUND.label
export const BREATH_WEEK_TARGET = SETTINGS.targets.breathWeeklyMin
export const BREATH_TESTS_REAL = BREATH_TESTS
/** The method the hour asks for, at the mock's three moments: the daily one in the morning and by day (a
 *  method with a hold is never the default of the middle of the day), the evening one at night (its
 *  «متى يُستعمل» line names the evening). */
export const BREATH_SUGGESTED: Record<TimeOfDay, string> = { morning: 'calm', day: 'calm', evening: 'four-seven-eight' }

/** One phase of a breath: what is said, and for how many whole seconds. */
export type PhaseKind = 'inhale' | 'inhale2' | 'holdIn' | 'exhale' | 'holdOut'
export interface Phase { kind: PhaseKind; word: string; secs: number }
const PHASE_WORD: Record<PhaseKind, string> = { inhale: 'شهيق', inhale2: 'شهيق قصير', holdIn: 'حبس', exhale: 'زفير', holdOut: 'حبس' }
/** The phases of one cycle in order, without the ones that last 0 seconds (cyclic sighing: inhale, the
 *  short second inhale, exhale). */
export function phasesOf(p: Pick<BreathPattern, 'inhale' | 'inhale2' | 'holdIn' | 'exhale' | 'holdOut'>): Phase[] {
  const all: [PhaseKind, number][] = [['inhale', p.inhale], ['inhale2', p.inhale2 ?? 0], ['holdIn', p.holdIn], ['exhale', p.exhale], ['holdOut', p.holdOut]]
  return all.filter(([, secs]) => secs > 0).map(([kind, secs]) => ({ kind, word: PHASE_WORD[kind], secs }))
}
/** Seconds of one whole cycle. */
export const cycleSeconds = (p: BreathPattern) => phasesOf(p).reduce((a, ph) => a + ph.secs, 0)
/** Seconds of the whole fixed session: whole cycles, so it never ends in the middle of a phase. */
export const plannedSeconds = (p: BreathPattern) => p.cycles * cycleSeconds(p)

/** Where a session is at `elapsed` seconds: the cycle (1 to cycles), the phase, and the whole seconds
 *  left in it (counted down; 4 at its start, 1 at its end). */
export function phaseAt(p: BreathPattern, elapsed: number) {
  const len = cycleSeconds(p)
  const e = Math.max(0, Math.min(elapsed, plannedSeconds(p) - 1e-6))
  const idx = Math.floor(e / len)
  const within = e - idx * len
  const phases = phasesOf(p)
  let start = 0
  for (const ph of phases) {
    if (within < start + ph.secs) return { cycle: idx + 1, phase: ph, left: Math.max(1, Math.ceil(start + ph.secs - within - 1e-9)) }
    start += ph.secs
  }
  const last = phases[phases.length - 1]
  return { cycle: idx + 1, phase: last, left: 1 }
}

/* ---------- التركيز ---------- */
/** The two ready templates of the real app: FOCUS_TEMPLATES in mock.ts. */
export const FOCUS_TEMPLATES_REAL = FOCUS_TEMPLATES
/** A plan that was stopped earlier: shown under «الخطط الموقوفة» with «تفعيل». */
export const FOCUS_STOPPED = [{ id: 'fp-old', title: 'قراءة تقنية', minutes: 30, goal: undefined as string | undefined, favorite: false, kind: 'light' as const }]
/** The days and time of the scheduled blocks (plans with a weekday mask and a start time). */
export const FOCUS_BLOCK_PLANS = [
  { id: 'b-1', plan: 'كتابة عميقة', days: 'الأحد والثلاثاء والخميس', time: '9:00', minutes: 50 },
  { id: 'b-2', plan: 'مراجعة المفردات', days: 'كل يوم', time: '5:00 مساءً', minutes: 25 },
]
export const WEEKDAYS_LONG = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
/** «تمديد» adds this many minutes. */
export const EXTEND_MINUTES = 5
/** From this many minutes past the plan, the wrap-up offers «حفظ بالمدة المقررة». */
export const OVERFLOW_OFFER_MINUTES = 60
/** The duration habits a plan can feed with its minutes: the LIVE list (Task 7), so a created duration
 *  habit can be chosen too. Pass the list from `useLiveHabits()` in a component, so it re-renders. */
export const planHabits = (list = liveHabits()) => list.filter((h) => h.kind === 'duration').map((h) => ({ code: h.code, title: h.title }))
/** The habit linked to a plan, when one is (the minutes go to it on save). */
export const PLAN_HABIT: Record<string, string> = { 'fp-vocab': 'english-min' }
/** The mock clock of each moment, to say when a running session ends. Minutes since midnight. */
export const SESSION_CLOCK: Record<TimeOfDay, number> = { morning: 7 * 60 + 40, day: 13 * 60 + 20, evening: 21 * 60 + 10 }
/** One session at a time: the words under a disabled «بدء» on the three session pages, and the toast
 *  when a link or a demo entry asks for a second session (session-store `busyWith`). */
export const SESSION_BUSY = 'جلسة جارية الآن. تُنهى أولاً.'
