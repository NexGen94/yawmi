/* Extra mock data for the «اليوم» group, shaped like mock.ts. Fake and neutral; the controller may
   fold it into mock.ts (listed in the group's report). No real journals, names or plan codes. */
import { JOURNAL_DAYS, MORNING_ENTRY, type IconName } from '@/data/mock'

/** The source of a proposed priority: what the AI drew it from (the real app shows «المصدر» and a badge). */
export interface PrioritySource {
  kind: string
  /** an outcome code, always shown with its name */
  code?: string
  name: string
}

/** What «اقتراح أولويات» proposes in the mock: three priorities, each with its source. */
export const MORNING_SUGGESTIONS: { title: string; source: PrioritySource }[] = [
  { title: 'إنهاء تمارين الوحدة الثالثة', source: { kind: 'محطة متأخرة', code: 'O4', name: 'شهادة مهنية' } },
  { title: 'مسودة فقرة المقال الأول', source: { kind: 'هدف', code: 'O8', name: 'كتابة أسبوعية منتظمة' } },
  { title: 'محادثة باللغة الثانية 20 دقيقة', source: { kind: 'عادة', name: 'جلسة محادثة باللغة الثانية' } },
]

/** The planned focus minutes of the morning: mock.ts MORNING_ENTRY.minuteOptions (30, 60, 90, 120, 175). */
export const PLANNED_MINUTES = MORNING_ENTRY.minuteOptions

/** «في مثل هذا اليوم»: at most two lines, a week ago and a month ago (the real app). mock.ts holds the
 *  month line (ON_THIS_DAY); this is the week line. */
export const ON_THIS_DAY_WEEK = { label: 'قبل أسبوع', when: '8 نوفمبر', text: JOURNAL_DAYS.find((d) => d.iso === '2026-11-08')?.evening?.note ?? '' }

/** The day of the unsaved draft from yesterday. */
export const YESTERDAY = { label: 'السبت 14 نوفمبر', short: 'أمس' }

/** The limits of the server for the day page (real app: limits.ts). */
export const DAY_LIMITS = { title: 120, enthusiasm: 200, gratitude: 200, note: 2000, win: 300, learned: 300, feelings: 6, activities: 12 }

/** The cycle's focus outcomes shown in the context column (codes with their names). */
export const CYCLE_OUTCOMES = ['O1', 'O3', 'O7']

/** The reasons a save can be refused (the real app maps server errors to words). */
export const REFUSAL_REASON = 'لم يستجب الخادم'

/** The pairing demo: a code that the mock treats as expired, to show the field error. */
export const PAIRING_DEMO = { valid: 'ABCD2345', expired: 'ZZZZ9999' }

/** The sections of the evening and morning rituals (the steps). */
export const MORNING_STEPS: { title: string; icon: IconName }[] = [
  { title: 'الأولويات والوقت', icon: 'flag' },
  { title: 'الحماس والامتنان', icon: 'sparkle' },
  { title: 'اليومية', icon: 'pen' },
]
export const EVENING_STEPS: { title: string; icon: IconName }[] = [
  { title: 'المزاج', icon: 'smile' },
  { title: 'الأولويات والحالة', icon: 'flag' },
  { title: 'الامتنان واليومية', icon: 'pen' },
]

/** The morning summary of the AI, shown on the morning page only when the setting puts the daily
 *  check-in in the morning (ai_checkin = morning; the mock's setting is evening, so `?ai=morning`). */
export const MORNING_INSIGHT = {
  lines: ['أمس أُغلق بـ12 من 16 عادة، و95 دقيقة تركيز من 120.', 'الوحدة الثالثة متأخرة 3 أيام: هي أول ما يُقترح اليوم.'],
  sources: 3,
}
