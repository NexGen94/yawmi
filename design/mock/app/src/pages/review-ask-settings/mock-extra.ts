/* Extra mock data for «المراجعة واسأل والإعدادات», shaped like src/data/mock.ts and derived from it.
   Fake and neutral: no real journals, names or plan codes; western digits; clock hours only.
   The controller may fold these into mock.ts (listed in the group's report). */
import { MOOD_30, OUTCOMES, type Hue, type IconName } from '@/data/mock'

/* ---------- المراجعة · الأسبوع ---------- */
/** «تمّ، ومعطَّل، والتالي» of the week (the real app draws them from the goals and the logs). */
export const REVIEW_LISTS = {
  done: ['إنهاء الوحدة الثانية من دورة البيانات', 'خمس جلسات تركيز عميق', 'مسودة فقرة المقال الأول'],
  blocked: ['الوحدة الثالثة متأخرة ثلاثة أيام', 'محادثة إنجليزية مرة واحدة من ثلاث'],
  next: ['اختبار تحديد المستوى يوم 18 نوفمبر', 'نقل المحادثة إلى بعد التركيز الصباحي'],
}
/** The journal days of the week and the daily-habit days (the real app's four figures). */
export const REVIEW_JOURNAL = { morning: 5, evening: 4, days: 7, habitDays: 5 }

/** The weekly insight (feature 21): at most two lines, a question, the days and the cards of its sources. */
export const REVIEW_INSIGHT = {
  lines: [
    'أفضل الأيام كانت الخميس والسبت، وكلاهما بدأ بيومية الصباح.',
    'التعلّم متأخر لأن جلسات المحادثة جاءت مرة واحدة من ثلاث.',
  ],
  question: 'ما الذي يجعل المحادثة تأتي بعد التركيز الصباحي؟',
  deeper: ['ما الذي تغيّر يوم الأربعاء؟', 'أي العادات تسبق أفضل الأيام؟', 'ما أقصر خطوة للوحدة الثالثة؟'],
  days: ['12 نوفمبر', '14 نوفمبر'],
  sources: [
    { kind: 'يومية الصباح', title: 'أيام كُتبت فيها', value: '5 من 7', trend: [1, 1, 0, 1, 1, 1, 0] },
    { kind: 'عادة', title: 'جلسة محادثة إنجليزية', value: '1 من 3', trend: [0, 0, 1, 0, 0, 0, 0] },
    { kind: 'يومية المساء', title: 'المشي ساعد', value: null as string | null, trend: [] as number[] },
  ],
}

/** The earlier weekly reviews, newest first (each opens in a Disclosure). */
export const PREVIOUS_REVIEWS = [
  { week: 'أسبوع 2 نوفمبر', lines: ['أسبوع ثابت في عادات الصباح، والتركيز أقل من الهدف بساعتين.', 'المزاج أعلى في الأيام التي سبقها نوم مبكر.'], days: ['3 نوفمبر', '6 نوفمبر'] },
  { week: 'أسبوع 26 أكتوبر', lines: ['بداية الدورة: ثلاث عادات جديدة، وكلها فوق النصف.'], days: ['31 أكتوبر'] },
]

/** The whole cycle's pace (direction C's two lines): the mean of the started outcomes, per week. */
export const CYCLE_LINES = (() => {
  const started = OUTCOMES.filter((o) => o.actual.length > 1)
  const n = started[0].actual.length
  const mean = (k: 'actual' | 'required') => Array.from({ length: n }, (_, i) => Math.round(started.reduce((a, o) => a + o[k][i], 0) / started.length))
  return { actual: mean('actual'), required: mean('required'), labels: ['31 أكت', '7', '14', '21', 'اليوم'] }
})()

/* ---------- المراجعة · السجل ---------- */
export interface JournalDay {
  iso: string
  day: string
  week: string
  mood: number | null
  feelings: string[]
  morning?: { priorities: string[]; minutes?: number; gratitude?: string }
  evening?: { win?: string; learned?: string; note?: string }
}
/** Two weeks of entries, newest first. Today has none yet (the timeline's first slot invites it). */
export const JOURNAL_DAYS: JournalDay[] = [
  { iso: '2026-11-14', day: 'السبت 14 نوفمبر', week: 'هذا الأسبوع', mood: 4, feelings: ['رضا', 'هدوء'], morning: { priorities: ['ثلاث أولويات', 'تركيز 90 دقيقة'], minutes: 90 }, evening: { win: 'يوم جيد، والمشي ساعد.', learned: 'الجلسة الأولى أعمق حين تكون قبل الرسائل.' } },
  { iso: '2026-11-13', day: 'الجمعة 13 نوفمبر', week: 'هذا الأسبوع', mood: 5, feelings: ['امتنان', 'هدوء'], morning: { priorities: ['يوم عائلي'] }, evening: { win: 'رحلة قصيرة وقراءة.' } },
  { iso: '2026-11-12', day: 'الخميس 12 نوفمبر', week: 'هذا الأسبوع', mood: 4, feelings: ['حماس'], morning: { priorities: ['الوحدة الثالثة أولاً', 'فقرة المقال'], minutes: 120 }, evening: { win: 'بدأت المقال.', note: 'لم تنتهِ الوحدة.' } },
  { iso: '2026-11-11', day: 'الأربعاء 11 نوفمبر', week: 'هذا الأسبوع', mood: 2, feelings: ['تعب', 'تشتّت'], morning: { priorities: ['نوم متأخر: أولوية واحدة'], minutes: 60 }, evening: { note: 'يوم متقطّع.' } },
  { iso: '2026-11-10', day: 'الثلاثاء 10 نوفمبر', week: 'هذا الأسبوع', mood: 4, feelings: ['رضا'], morning: { priorities: ['مراجعة المفردات', 'تمرين الواجهة'], minutes: 90 } },
  { iso: '2026-11-09', day: 'الإثنين 9 نوفمبر', week: 'هذا الأسبوع', mood: 3, feelings: ['هدوء'], evening: { win: 'خمس جلسات قصيرة.' } },
  { iso: '2026-11-07', day: 'السبت 7 نوفمبر', week: 'أسبوع 2 نوفمبر', mood: 4, feelings: ['فخر'], morning: { priorities: ['إنهاء الوحدة الثانية'], minutes: 120 }, evening: { win: 'أنهيت الوحدة الثانية.' } },
  { iso: '2026-11-05', day: 'الخميس 5 نوفمبر', week: 'أسبوع 2 نوفمبر', mood: 3, feelings: ['ملل'], morning: { priorities: ['يوم إداري'] }, evening: { note: 'نص وهمي قصير.' } },
]
/** A month in one sentence (feature 15), and the commitment line. */
export const MONTH_CARDS = [
  { month: 'نوفمبر', sentence: '12 يوماً بيومية صباح، و11 بيومية مساء، ومتوسط المزاج 3.6 · للوعي الذاتي', commitment: { reached: 11, total: 15 } },
  { month: 'أكتوبر', sentence: 'يوم واحد بيوميتين، ومزاج 4 · للوعي الذاتي', commitment: { reached: 1, total: 1 } },
]

/* ---------- المراجعة · المزاج ---------- */
/** The last 30 days with their dates (oldest first), from MOOD_30. 0 = not logged. */
export const MOOD_DAYS = MOOD_30.map((v, i) => {
  const d = new Date(2026, 9, 17 + i) // 17 Oct → 15 Nov
  return { iso: d.toISOString().slice(0, 10), day: d.getDate(), month: d.getMonth() + 1, weekday: d.getDay(), mood: v }
})
/** Mood on the days of a habit against the other days (feature 19). Description, never a cause. */
export const MOOD_BY_HABIT: { code: string; title: string; icon: IconName; hue: Hue; withAvg: number; withoutAvg: number; days: number }[] = [
  { code: 'walk-15', title: 'مشي الصباح 15 دقيقة', icon: 'walk', hue: 'hab', withAvg: 4.2, withoutAvg: 3.1, days: 11 },
  { code: 'meditate', title: 'جلسة تأمل 10 دقائق', icon: 'lotus', hue: 'bre', withAvg: 3.9, withoutAvg: 3.4, days: 14 },
  { code: 'read-20', title: 'قراءة 20 دقيقة', icon: 'book', hue: 'foc', withAvg: 3.8, withoutAvg: 3.5, days: 9 },
]
export const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']

/* ---------- اسأل ---------- */
export interface AskAnswer {
  lines: string[]
  days: string[]
  sources: { kind: string; title: string; day: string; value?: string; trend?: number[] }[]
  question: string
  deeper: string[]
}
/** One answer per ready question (ASK_SUGGESTED). Estimates, never therapy, diagnosis or financial advice. */
export const ASK_ANSWERS: Record<string, AskAnswer> = {
  'ما الذي يعيق التعلّم هذا الأسبوع؟': {
    lines: ['جلسات المحادثة جاءت مرة واحدة من ثلاث، والوحدة الثالثة بلا جلسة منذ الأربعاء.', 'الأيام التي بدأت بيومية الصباح كان فيها تعلّم أكثر.'],
    days: ['11 نوفمبر', '12 نوفمبر', '14 نوفمبر'],
    sources: [
      { kind: 'عادة', title: 'جلسة محادثة إنجليزية', day: '9–15 نوفمبر', value: '1 من 3', trend: [0, 0, 1, 0, 0, 0, 0] },
      { kind: 'محطة', title: 'الوحدة الثالثة', day: '12 نوفمبر', value: 'متأخرة 3 أيام' },
      { kind: 'يومية الصباح', title: 'الوحدة الثالثة أولاً', day: '12 نوفمبر' },
    ],
    question: 'أي يوم هذا الأسبوع يتسع لجلسة محادثة بعد التركيز؟',
    deeper: ['ما أقصر خطوة للوحدة الثالثة؟', 'هل يساعد نقل المحادثة إلى الصباح؟', 'ما الذي حدث يوم الأربعاء؟'],
  },
  'متى يكون تركيزي أعلى؟': {
    lines: ['التركيز أعلى بين 9:00 و11:00 صباحاً، في الأيام التي سبقها مشي الصباح.', 'الجلسات بعد 5:00 مساءً أقصر بنحو الثلث.'],
    days: ['9 نوفمبر', '12 نوفمبر', '14 نوفمبر'],
    sources: [
      { kind: 'جلسة تركيز', title: 'كتابة عميقة · 50 دقيقة', day: '14 نوفمبر', value: '72 من 100', trend: [64, 88, 41, 70, 75, 72] },
      { kind: 'يومية المساء', title: 'المشي ساعد', day: '14 نوفمبر' },
      { kind: 'جلسة تركيز', title: 'مراجعة المفردات · 45 دقيقة', day: '12 نوفمبر', value: '45 دقيقة' },
    ],
    question: 'هل تُحجز ساعة التاسعة للجلسة الأعمق غداً؟',
    deeper: ['ما الذي يقصّر جلسات المساء؟', 'كم دقيقة تركيز في أفضل يوم؟', 'هل المشي قبل الجلسة شرط؟'],
  },
  'اقتراح أولويات الغد': {
    lines: ['الوحدة الثالثة أولاً لأنها المتأخرة، ثم فقرة المقال، ثم محادثة 20 دقيقة.', 'المجموع نحو 120 دقيقة، كمتوسط الأيام الجيدة.'],
    days: ['12 نوفمبر', '14 نوفمبر'],
    sources: [
      { kind: 'محطة', title: 'الوحدة الثالثة · O4', day: '12 نوفمبر', value: 'متأخرة' },
      { kind: 'هدف', title: 'مسودة المقال الأول · O8', day: '18 نوفمبر', value: 'بعد 3 أيام' },
    ],
    question: 'أي الثلاث تبدأ قبل الرسائل؟',
    deeper: ['هل تكفي أولويتان غداً؟', 'أين تقع جلسة التركيز الأولى؟', 'ما الذي يؤجَّل إلى الأحد؟'],
  },
  'ما العادات الأضعف هذا الشهر؟': {
    lines: ['الأضعف: جلسة المحادثة (40%) ونوم قبل منتصف الليل (52%).', 'كلتاهما أعلى في أيام الأسبوع منها في نهايته.'],
    days: ['1–15 نوفمبر'],
    sources: [
      { kind: 'عادة', title: 'جلسة محادثة إنجليزية', day: 'نوفمبر', value: '40%', trend: [50, 45, 40, 42, 38, 40] },
      { kind: 'عادة', title: 'نوم قبل منتصف الليل', day: 'نوفمبر', value: '52%', trend: [60, 58, 55, 50, 52, 52] },
    ],
    question: 'أيهما أسهل بداية الأسبوع القادم؟',
    deeper: ['ما الذي يسبق ليالي النوم المبكر؟', 'هل تصلح المحادثة كل يومين؟', 'أي عادة تقوى أسرع؟'],
  },
}
/** A typed question that is not a ready one gets this answer (the mock has no model). */
export const ASK_FALLBACK: AskAnswer = {
  lines: ['في الأيام السبعة الأخيرة: العادات 74%، والتركيز 7 ساعات و10 دقائق، والمزاج 3.6 من 5.', 'لا نمط واضح للسؤال المكتوب في هذا المدى.'],
  days: ['9–15 نوفمبر'],
  sources: [{ kind: 'ملخص', title: 'أرقام الأسبوع', day: '9–15 نوفمبر', value: '74%' }],
  question: 'هل يُعاد السؤال على 30 يوماً؟',
  deeper: ['ما العادات الأضعف هذا الشهر؟', 'متى يكون تركيزي أعلى؟'],
}

/* ---------- الإعدادات ---------- */
/** «العدسات» (feature 23): standing rules the person writes. Placeholders, not the owner's words. */
export const LENSES = [
  { id: 'lens-1', text: 'قراءة الأيام بالأسبوع لا باليوم الواحد', active: true },
  { id: 'lens-2', text: 'ذكر الرقم قبل الوصف', active: false },
]
/** The real app's weekly breathing target (breath_weekly_target_min); mock.ts has a daily 5. */
export const TARGETS = { focusDaily: '120', breathWeekly: '35' }
export const REMINDERS = [
  { key: 'morning', label: 'الصباح', time: '07:30', days: [0, 1, 2, 3, 4, 5, 6], on: true },
  { key: 'evening', label: 'المساء', time: '21:00', days: [0, 1, 2, 3, 4, 5, 6], on: true },
  { key: 'weekly', label: 'المراجعة', time: '20:00', days: [0], on: true },
] as const
export const LATE_NOTICE = { on: true, time: '20:30' }
export const SHORTCUTS_ALL = [
  { keys: ['Ctrl+K'], does: 'اسأل، من أي مكان' },
  { keys: ['/'], does: 'اسأل، خارج الحقول' },
  { keys: ['G', 'H'], does: 'الرئيسية' },
  { keys: ['G', 'D'], does: 'اليوم' },
  { keys: ['G', 'A'], does: 'العادات' },
  { keys: ['G', 'O'], does: 'الأهداف' },
  { keys: ['N'], does: 'تسجيل عادة' },
]
