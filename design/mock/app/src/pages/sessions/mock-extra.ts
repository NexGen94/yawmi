/* «الجلسات»: data the pages need that src/data/mock.ts does not hold (or holds differently from the
   real app). Fake and neutral, shaped like mock.ts. Listed in the report so the controller can fold
   it into mock.ts. Sources: web/src/breath/patterns.ts, web/src/focus/calc.ts, web/src/pages/focus/*.
   No prayer times, western digits, no health measures: the test numbers are personal and fake. */
import type { IconName } from '@/data/mock'
import { BREATH_METHODS, BREATH_MINUTES, BREATH_RATES, BREATH_SOUND, BREATH_TESTS, FOCUS_TEMPLATES, HABITS, SETTINGS } from '@/data/mock'
import type { TimeOfDay } from '@/mock/state'

/* ---------- التنفّس ---------- */
/* The styles, rates, length, sound and tests are shared facts, in mock.ts (BREATH_METHODS, BREATH_RATES,
   BREATH_MINUTES, BREATH_SOUND, BREATH_TESTS, SETTINGS.targets.breathWeeklyMin); these are the names
   this group's pages use for them. */
export interface BreathPattern { id: string; title: string; inhale: number; exhale: number; rate: number; icon: IconName }
export const BREATH_PATTERNS: BreathPattern[] = BREATH_METHODS.map((m) => ({ id: m.id, title: m.title, inhale: m.inhale, exhale: m.exhale, rate: m.perMinute, icon: m.icon }))
export { BREATH_RATES }
export const BREATH_MIN_MINUTES = BREATH_MINUTES.min
export const BREATH_MAX_MINUTES = BREATH_MINUTES.max
export const BREATH_DEFAULT_MINUTES = BREATH_MINUTES.default
export const BREATH_SOUND_LABEL = BREATH_SOUND.label
export const BREATH_WEEK_TARGET = SETTINGS.targets.breathWeeklyMin
export const BREATH_TESTS_REAL = BREATH_TESTS
/** The style the hour asks for (timing.ts suggestPattern), at the mock's three moments. */
export const BREATH_SUGGESTED: Record<TimeOfDay, string> = { morning: 'energize', day: 'focus', evening: 'sleep' }

/** Seconds of the inhale and the exhale of one breath at a rate. */
export function cycleOf(p: Pick<BreathPattern, 'inhale' | 'exhale'>, rate: number) {
  const len = 60 / rate
  const total = p.inhale + p.exhale
  return { inhale: (len * p.inhale) / total, exhale: (len * p.exhale) / total, length: len }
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
/** The duration habits a plan can feed with its minutes. */
export const PLAN_HABITS = HABITS.filter((h) => h.kind === 'duration').map((h) => ({ code: h.code, title: h.title }))
/** The habit linked to a plan, when one is (the minutes go to it on save). */
export const PLAN_HABIT: Record<string, string> = { 'fp-vocab': 'english-min' }
/** The mock clock of each moment, to say when a running session ends. Minutes since midnight. */
export const SESSION_CLOCK: Record<TimeOfDay, number> = { morning: 7 * 60 + 40, day: 13 * 60 + 20, evening: 21 * 60 + 10 }
