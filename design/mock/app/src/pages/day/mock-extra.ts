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

/* ---------- طقس التخطيط الصباحي (ثلاث خطوات: الاختيار، المدة، الحمل) ---------- */
export const RITUAL_STEPS: { title: string; short: string; icon: IconName }[] = [
  { title: 'اختيار ما يدخل اليوم', short: 'الاختيار', icon: 'list' },
  { title: 'تقدير المدة لكل بند', short: 'المدة', icon: 'timer' },
  { title: 'مراجعة الحمل', short: 'الحمل', icon: 'pulse' },
]
/** The minutes the day can hold (after work and rest), in the options the review offers. */
export const AVAILABLE_OPTIONS = [240, 300, 360, 420, 480]
export const DEFAULT_AVAILABLE = 300
export const ESTIMATE = { min: 10, max: 180, step: 5, byPriority: 40, byTask: 30 }
/** Suggestions the week holds that are not due today: they appear unticked, as «اقتراحات من الأسبوع». */
export const RITUAL_SUGGESTED: { id: string; title: string; est: number; sub: string }[] = [
  { id: 'x:notes', title: 'مراجعة ملاحظات الدورة', est: 40, sub: 'من خطة الأسبوع' },
  { id: 'x:sources', title: 'ترتيب ملف المصادر', est: 25, sub: 'من خطة الأسبوع' },
  { id: 'x:chapter', title: 'قراءة فصل من الكتاب', est: 50, sub: 'من خطة الأسبوع' },
]

/* ---------- خط اليوم المرئي ---------- */
export type BlockKind = 'habit' | 'task' | 'session' | 'rest'
export interface DayBlock { id: string; kind: BlockKind; title: string; /** minutes since midnight */ start: number; /** minutes */ dur: number; icon: IconName }
const at = (h: number, m = 0) => h * 60 + m
/** The day of the mock, in order. The three clocks of the toolbar (7:40، 1:20، 9:10) each fall inside one block. */
export const DAY_BLOCKS: DayBlock[] = [
  { id: 'b-water', kind: 'habit', title: 'كوب ماء وتنفّس بطيء', start: at(6, 15), dur: 15, icon: 'drop' },
  { id: 'b-walk', kind: 'habit', title: 'مشي الصباح', start: at(6, 40), dur: 20, icon: 'walk' },
  { id: 'b-breakfast', kind: 'rest', title: 'فطور وهدوء', start: at(7, 15), dur: 40, icon: 'leaf' },
  { id: 'b-focus', kind: 'session', title: 'تركيز: الوحدة الثالثة', start: at(8, 30), dur: 90, icon: 'timer' },
  { id: 'b-break', kind: 'rest', title: 'استراحة قصيرة', start: at(10, 0), dur: 15, icon: 'leaf' },
  { id: 'b-ex', kind: 'task', title: 'حل تمارين الوحدة الثالثة', start: at(10, 15), dur: 45, icon: 'tasks' },
  { id: 'b-mentor', kind: 'task', title: 'إرسال ملاحظات الأسبوع إلى المرشد', start: at(11, 15), dur: 30, icon: 'tasks' },
  { id: 'b-lunch', kind: 'rest', title: 'غداء وراحة', start: at(13, 0), dur: 60, icon: 'leaf' },
  { id: 'b-lang', kind: 'habit', title: 'دقائق اللغة الثانية', start: at(14, 30), dur: 30, icon: 'lang' },
  { id: 'b-read', kind: 'habit', title: 'قراءة 20 دقيقة', start: at(16, 30), dur: 20, icon: 'book' },
  { id: 'b-med', kind: 'session', title: 'جلسة تأمل', start: at(19, 30), dur: 10, icon: 'seated' },
  { id: 'b-close', kind: 'habit', title: 'يومية المساء', start: at(21, 0), dur: 15, icon: 'pen' },
]
export const KIND_WORD: Record<BlockKind, string> = { habit: 'عادة', task: 'مهمة', session: 'جلسة', rest: 'راحة' }
export const KIND_HUE: Record<BlockKind, 'hab' | 'foc' | 'bre' | 'moo'> = { habit: 'hab', task: 'foc', session: 'bre', rest: 'moo' }

/* ---------- الإغلاق الهادئ المسائي: ثلاث لمسات ---------- */
export const SHUTDOWN_STEPS: { title: string; short: string; icon: IconName }[] = [
  { title: 'ما أُنجز اليوم', short: 'ما أُنجز', icon: 'check' },
  { title: 'ما ينتقل إلى الغد', short: 'إلى الغد', icon: 'cal' },
  { title: 'سطر امتنان', short: 'الامتنان', icon: 'heart' },
]
