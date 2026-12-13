/* Extra mock data for «المراجعة واسأل والإعدادات», shaped like src/data/mock.ts and derived from it.
   Fake and neutral: no real journals, names or plan codes; western digits; clock hours only.
   The controller may fold these into mock.ts (listed in the group's report). */
import { ASK_SUGGESTED_PLAIN, MOOD_30, OUTCOMES, SETTINGS, type Hue, type IconName } from '@/data/mock'

/* ---------- المراجعة · الأسبوع ---------- */
/** «تمّ، ومعطَّل، والتالي» of the week (the real app draws them from the goals and the logs). */
export const REVIEW_LISTS = {
  done: ['إنهاء الوحدة الثانية من دورة البيانات', 'خمس جلسات تركيز عميق', 'مسودة فقرة المقال الأول'],
  blocked: ['الوحدة الثالثة متأخرة ثلاثة أيام', 'محادثة باللغة الثانية مرة واحدة من ثلاث'],
  next: ['اختبار تحديد المستوى يوم 18 نوفمبر', 'نقل المحادثة إلى بعد التركيز الصباحي'],
}
/** The journal days of the week and the daily-habit days (the real app's four figures). */
export const REVIEW_JOURNAL = { morning: 5, evening: 4, days: 7, habitDays: 5 }

/** The weekly insight (feature 21): at most two lines, a question, the days and the cards of its sources. */
export const REVIEW_INSIGHT = {
  lines: [
    'أفضل الأيام كانت الخميس والسبت، وكلاهما بدأ بيومية الصباح.',
    'مجال العمل خلف الوتيرة، وجلسات المحادثة جاءت مرة واحدة من ثلاث.',
  ],
  /** the same two lines when «إظهار المجالات» is off: no domain is named (review m-2) */
  linesPlain: [
    'أفضل الأيام كانت الخميس والسبت، وكلاهما بدأ بيومية الصباح.',
    'بعض الأهداف الكبيرة خلف الوتيرة، وجلسات المحادثة جاءت مرة واحدة من ثلاث.',
  ],
  question: 'ما الذي يجعل المحادثة تأتي بعد التركيز الصباحي؟',
  deeper: ['ما الذي تغيّر يوم الأربعاء؟', 'أي العادات تسبق أفضل الأيام؟', 'ما أقصر خطوة للوحدة الثالثة؟'],
  days: ['12 نوفمبر', '14 نوفمبر'],
  sources: [
    { kind: 'يومية الصباح', title: 'أيام كُتبت فيها', value: '5 من 7', trend: [1, 1, 0, 1, 1, 1, 0] },
    { kind: 'عادة', title: 'جلسة محادثة باللغة الثانية', value: '1 من 3', trend: [0, 0, 1, 0, 0, 0, 0] },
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
/** The journal days are shared facts (mock.ts JOURNAL_DAYS). */
export { JOURNAL_DAYS, type JournalDay } from '@/data/mock'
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
  { code: 'morning-walk', title: 'مشي الصباح 15 دقيقة', icon: 'walk', hue: 'hab', withAvg: 4.2, withoutAvg: 3.1, days: 11 },
  { code: 'meditate', title: 'جلسة تأمل 10 دقائق', icon: 'seated', hue: 'bre', withAvg: 3.9, withoutAvg: 3.4, days: 14 },
  { code: 'read-20', title: 'قراءة 20 دقيقة', icon: 'book', hue: 'foc', withAvg: 3.8, withoutAvg: 3.5, days: 9 },
]
/** the month names: the one list in src/ui/words.ts */
export { MONTHS } from '@/ui/words'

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
  'ما الذي يعيق مجال التعلّم هذا الأسبوع؟': {
    lines: ['جلسات المحادثة جاءت مرة واحدة من ثلاث، والوحدة الثالثة بلا جلسة منذ الأربعاء.', 'الأيام التي بدأت بيومية الصباح كان فيها تعلّم أكثر.'],
    days: ['11 نوفمبر', '12 نوفمبر', '14 نوفمبر'],
    sources: [
      { kind: 'عادة', title: 'جلسة محادثة باللغة الثانية', day: '9–15 نوفمبر', value: '1 من 3', trend: [0, 0, 1, 0, 0, 0, 0] },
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
      { kind: 'محطة', title: 'الوحدة الثالثة', day: '12 نوفمبر', value: 'متأخرة' },
      { kind: 'هدف', title: 'مسودة المقال الأول', day: '18 نوفمبر', value: 'بعد 3 أيام' },
    ],
    question: 'أي الثلاث تبدأ قبل الرسائل؟',
    deeper: ['هل تكفي أولويتان غداً؟', 'أين تقع جلسة التركيز الأولى؟', 'ما الذي يؤجَّل إلى الأحد؟'],
  },
  'ما العادات الأضعف هذا الشهر؟': {
    lines: ['الأضعف: مشي الصباح 15 دقيقة (47%) ونوم قبل منتصف الليل (52%).', 'كلتاهما أعلى في أيام الأسبوع منها في نهايته.'],
    days: ['1–15 نوفمبر'],
    sources: [
      { kind: 'عادة', title: 'مشي الصباح 15 دقيقة', day: 'نوفمبر', value: '47%', trend: [58, 55, 50, 49, 46, 47] },
      { kind: 'عادة', title: 'نوم قبل منتصف الليل', day: 'نوفمبر', value: '52%', trend: [60, 58, 55, 50, 52, 52] },
    ],
    question: 'أيهما أسهل بداية الأسبوع القادم؟',
    deeper: ['ما الذي يسبق ليالي النوم المبكر؟', 'هل يصلح المشي كل يومين؟', 'أي عادة تقوى أسرع؟'],
  },
}
/** A typed question that is not a ready one gets this answer (the mock has no model). */
// the plain form of a ready question that names a domain gets the same answer (data/mock.ts ASK_SUGGESTED_PLAIN)
for (const [named, plain] of Object.entries(ASK_SUGGESTED_PLAIN)) if (ASK_ANSWERS[named]) ASK_ANSWERS[plain] = ASK_ANSWERS[named]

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
/** The two numeric targets as the settings form edits them (text), from mock.ts SETTINGS.targets. */
export const TARGETS = { focusDaily: String(SETTINGS.targets.focusDailyMin), breathWeekly: String(SETTINGS.targets.breathWeeklyMin) }
export const REMINDERS = [
  { key: 'morning', label: 'الصباح', time: '07:30', days: [0, 1, 2, 3, 4, 5, 6], on: true },
  { key: 'evening', label: 'المساء', time: '21:00', days: [0, 1, 2, 3, 4, 5, 6], on: true },
  { key: 'weekly', label: 'المراجعة', time: '20:00', days: [0], on: true },
] as const
export const LATE_NOTICE = { on: true, time: '20:30' }
export { SHORTCUTS_ALL } from '@/shell/shortcuts'

/* ---------- المراجعة · أهداف الأسبوع (W23، نمط الأهداف الأسبوعية في Sunsama) ----------
   من واحد إلى ثلاثة أهداف للأسبوع القادم، كل هدف مربوط بهدف كبير، وأهداف الأسبوع الماضي بحالتها:
   تحقّق، أو نُقل، أو ما زال مفتوحاً. لا حكم على أحد: المفتوح ليس إخفاقاً، ويُنقل بلمسة. تواريخ ميلادية. */
export type WeekObjState = 'open' | 'achieved' | 'carried'
export interface WeekObjective { id: string; text: string; outcome: string }
export interface LastWeekObjective extends WeekObjective { state: WeekObjState }
export const WEEK_OBJ_MAX = 3
export const WEEK_OBJ_LAST_RANGE = '9 – 15 نوفمبر'
export const WEEK_OBJ_NEXT_RANGE = '16 – 22 نوفمبر'
/** Last week's objectives: one achieved by the figures above (the draft paragraph), two still open. */
export const WEEK_OBJ_LAST: LastWeekObjective[] = [
  { id: 'wo-l1', text: 'مسودة فقرة المقال الأول', outcome: 'O8', state: 'achieved' },
  { id: 'wo-l2', text: 'إنهاء الوحدة الثالثة من الدورة', outcome: 'O4', state: 'open' },
  { id: 'wo-l3', text: 'ثلاث جلسات محادثة باللغة الثانية', outcome: 'O3', state: 'open' },
]
/** The objective already set for next week (from «التالي» above: the level test). */
export const WEEK_OBJ_NEXT: WeekObjective[] = [
  { id: 'wo-n1', text: 'اختبار تحديد المستوى يوم 18 نوفمبر', outcome: 'O3' },
]
