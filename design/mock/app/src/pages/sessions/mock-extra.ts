/* «الجلسات»: data the pages need that src/data/mock.ts does not hold (or holds differently from the
   real app). Fake and neutral, shaped like mock.ts. Listed in the report so the controller can fold
   it into mock.ts. Sources: web/src/breath/patterns.ts, web/src/focus/calc.ts, web/src/pages/focus/*.
   No prayer times, western digits, no health measures: the test numbers are personal and fake. */
import type { IconName } from '@/data/mock'
import { HABITS } from '@/data/mock'
import type { TimeOfDay } from '@/mock/state'

/* ---------- التنفّس ---------- */
/** The six paced styles of the real app (breath/patterns.ts): an inhale and an exhale, no hold. */
export interface BreathPattern { id: string; title: string; inhale: number; exhale: number; rate: number; icon: IconName }
export const BREATH_PATTERNS: BreathPattern[] = [
  { id: 'calm', title: 'تهدئة', inhale: 2, exhale: 3, rate: 6, icon: 'wind' },
  { id: 'focus', title: 'تركيز', inhale: 1, exhale: 1, rate: 6, icon: 'target' },
  { id: 'sleep', title: 'تهيئة للنوم', inhale: 1, exhale: 2, rate: 5, icon: 'moon' },
  { id: 'energize', title: 'تنشيط الصباح', inhale: 1, exhale: 1, rate: 6.5, icon: 'sun' },
  { id: 'unwind', title: 'بعد العمل', inhale: 2, exhale: 3, rate: 5.5, icon: 'leaf' },
  { id: 'prepare', title: 'قبل موقف مهم', inhale: 1, exhale: 2, rate: 6, icon: 'flag' },
]
/** The four rates the app allows, breaths a minute. */
export const BREATH_RATES = [5, 5.5, 6, 6.5]
export const BREATH_MIN_MINUTES = 1
export const BREATH_MAX_MINUTES = 10
export const BREATH_DEFAULT_MINUTES = 5
/** The style the hour asks for (timing.ts suggestPattern), at the mock's three moments. */
export const BREATH_SUGGESTED: Record<TimeOfDay, string> = { morning: 'energize', day: 'focus', evening: 'sleep' }
/** The sound switch of the app is one on/off choice. */
export const BREATH_SOUND_LABEL = 'نغمة عند تبدّل المرحلة'
/** The weekly target of breathing minutes (setting breath_weekly_target_min). */
export const BREATH_WEEK_TARGET = 35
/** The two tests: exhale length (stops itself at 60 s) and the optional hold (30 s). Personal means. */
export const BREATH_TESTS_REAL = {
  exhale: { title: 'اختبار طول الزفير', cap: 60, mean: 14, start: 'بدء الزفير', stop: 'انتهاء الزفير' },
  hold: { title: 'اختبار حبس النفس', cap: 30, mean: 34, start: 'بدء الحبس', stop: 'انتهاء الحبس', note: 'يمكن التوقف في أي لحظة' },
}

/** Seconds of the inhale and the exhale of one breath at a rate. */
export function cycleOf(p: Pick<BreathPattern, 'inhale' | 'exhale'>, rate: number) {
  const len = 60 / rate
  const total = p.inhale + p.exhale
  return { inhale: (len * p.inhale) / total, exhale: (len * p.exhale) / total, length: len }
}

/* ---------- التركيز ---------- */
/** The two ready templates of the real app (focus/calc.ts), one tap each. */
export const FOCUS_TEMPLATES_REAL = [
  { id: 'tpl-morning', title: 'جلسة صباحية', minutes: 25 },
  { id: 'tpl-deep', title: 'عمل عميق', minutes: 90 },
]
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
