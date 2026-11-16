/* =====================================================================
   كل البيانات الوهمية للمحاكاة، من هذا الملف وحده.
   لا يوميات حقيقية، ولا قياسات صحية، ولا أسماء ولا رموز حقيقية من الخطة.
   لا أوقات صلاة ولا عبارات مربوطة بها: الأوقات ساعات.
   الأرقام غربية (0–9). اليوم: الأحد 15 نوفمبر 2026، الدورة 1 اليوم 16 من 84.
   الحالة القابلة للتغيير (التأشير والتخطي وغيرهما) في store.ts، وتبدأ من هنا.
   ===================================================================== */
import type { TimeOfDay } from '@/mock/state'
import { lateWord } from '@/ui/words'

/* ---------- الأنواع العامة ---------- */
/** The data hue of a thing: habits mint, focus sky, mood amber, breath teal, late coral. */
export type Hue = 'hab' | 'foc' | 'moo' | 'bre' | 'late' | 'ink'
/** Names of the icons in src/ui/Icon.tsx. */
export type IconName =
  | 'home' | 'sun' | 'moon' | 'chart' | 'wind' | 'timer' | 'chat' | 'plus' | 'check' | 'chev' | 'back' | 'down'
  | 'share' | 'x' | 'info' | 'gear' | 'clock' | 'dash' | 'play' | 'pause' | 'stop' | 'target' | 'cal' | 'pulse'
  | 'layers' | 'smile' | 'flame' | 'cloud' | 'cloud-off' | 'drop' | 'book' | 'lang' | 'pen' | 'walk' | 'lotus'
  | 'eye' | 'head' | 'star' | 'edit' | 'search' | 'refresh' | 'alert' | 'link' | 'list' | 'tree' | 'flag'
  | 'bell' | 'bell-off' | 'key' | 'phone' | 'sparkle' | 'send' | 'undo' | 'leaf' | 'bolt' | 'heart' | 'user' | 'grid'
  /* features round (2026-11-15): the seated figure of meditation (R13: it replaces the lotus, no religious
     hint), the tasks checklist, unlink, pin and note */
  | 'seated' | 'tasks' | 'unlink' | 'pin' | 'note'

export const TODAY = {
  iso: '2026-11-15',
  weekday: 'الأحد',
  dateLong: 'الأحد، 15 نوفمبر',
  dateShort: '15 نوفمبر',
  hijri: '5 جمادى الآخرة 1448',
  /** `startIso`: the first day of the plan and of cycle 1, ONE constant (the cycle rates, the plan's
   *  span, the earliest due date of a task read it) */
  cycle: { number: 1, day: 16, length: 84, title: 'الدورة 1', startIso: '2026-10-31' },
  /** «اليوم 16 من الدورة» */
  cycleLine: 'اليوم 16 من الدورة',
}

/** The last 7 days, oldest first. Time runs right to left on screen: the oldest at the right. */
export const WEEK_DAYS = [
  { iso: '2026-11-09', short: 'اثنين', day: 9 },
  { iso: '2026-11-10', short: 'ثلاثاء', day: 10 },
  { iso: '2026-11-11', short: 'أربعاء', day: 11 },
  { iso: '2026-11-12', short: 'خميس', day: 12 },
  { iso: '2026-11-13', short: 'جمعة', day: 13 },
  { iso: '2026-11-14', short: 'سبت', day: 14 },
  { iso: '2026-11-15', short: 'اليوم', day: 15 },
] as const

export const DAY_NAMES = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'] as const

/* ---------- العادات ---------- */
export type HabitGroup = 'wake' | 'day' | 'night'
export const HABIT_GROUPS: { key: HabitGroup; title: string; hint: string }[] = [
  { key: 'wake', title: 'بعد الاستيقاظ', hint: 'حتى حفظ الصباح' },
  { key: 'day', title: 'خلال اليوم', hint: 'حتى 3:00 مساءً' },
  { key: 'night', title: 'قبل النوم', hint: 'بعد الإغلاق' },
]

export type HabitKind = 'boolean' | 'count' | 'duration' | 'abstain'
/** The period a habit is judged on: the day, the week («3 مرات في الأسبوع») or the month (the real app has monthly habits). */
export type HabitPeriod = 'day' | 'week' | 'month'
/** The state of a habit today, the five states of the row in the board plus «clean» for abstain. */
export type HabitDayState = 'due' | 'done' | 'pending' | 'skipped' | 'vacation'

export interface Habit {
  code: string
  title: string
  icon: IconName
  hue: Hue
  group: HabitGroup
  kind: HabitKind
  /** «دقيقة»، «جلسة»، «مرة»، «بطاقة» */
  unit: string
  target: number
  /** The quick add of a count or duration habit («+5»). */
  step?: number
  period: HabitPeriod
  /** «كل يوم»، «كل يومين»، «3 مرات في الأسبوع» */
  schedule: string
  outcome?: string
  goalRef?: string
  /** The identity sentence, optional. */
  identity?: string
  /** The cue «بعد…»: what the habit follows, free text, optional (features round, N2). */
  cue?: string
  /** «قوة العادة» 0–100, an estimate. */
  strength: number
  /** The current streak through YESTERDAY (data/habits.ts adds today once it is logged: streakOf(code, s,
   *  today)); weekly habits count weeks. Agrees with the 60-day log (features round). */
  streak: number
  /** The longest run in the log. */
  bestStreak: number
  /** The last 7 days, oldest first: 1 done, 0 missed, - not scheduled, p pending, t today due, s skipped. */
  week: string
  /** The habit's start: its log begins here (at most 60 days back). Seven habits start 16 September so
   *  their streaks fit their log (features round). */
  createdIso: string
  archived?: boolean
}

export const HABITS: Habit[] = [
  { code: 'water', title: 'كوب ماء بعد الاستيقاظ', icon: 'drop', hue: 'hab', group: 'wake', kind: 'boolean', unit: 'مرة', target: 1, period: 'day', schedule: 'كل يوم', outcome: 'O1', goalRef: 'g-o1-1', strength: 92, streak: 21, bestStreak: 34, week: '1111111', createdIso: '2026-09-16' },
  { code: 'breath-slow', title: 'تنفّس بطيء', icon: 'wind', hue: 'bre', group: 'wake', kind: 'count', unit: 'جلسة', target: 1, step: 1, period: 'day', schedule: 'كل يوم', outcome: 'O11', goalRef: 'g-o11-1', strength: 74, streak: 3, bestStreak: 12, week: '110111p', createdIso: '2026-09-16' },
  { code: 'meditate', title: 'جلسة تأمل 10 دقائق', icon: 'seated', hue: 'bre', group: 'wake', kind: 'duration', unit: 'دقيقة', target: 10, step: 5, period: 'day', schedule: 'كل يوم', outcome: 'O11', goalRef: 'g-o11-1', cue: 'بعد كوب الماء', strength: 68, streak: 4, bestStreak: 9, week: '1011111', createdIso: '2026-10-31' },
  { code: 'morning-journal', title: 'يومية الصباح', icon: 'pen', hue: 'moo', group: 'wake', kind: 'boolean', unit: 'مرة', target: 1, period: 'day', schedule: 'كل يوم', outcome: 'O8', goalRef: 'g-o8-2', strength: 81, streak: 15, bestStreak: 15, week: '111111t', createdIso: '2026-10-31' },
  { code: 'visualize', title: 'تخيّل خطوات اليوم 5 دقائق', icon: 'eye', hue: 'bre', group: 'wake', kind: 'boolean', unit: 'مرة', target: 1, period: 'day', schedule: 'كل يوم', outcome: 'O11', strength: 55, streak: 2, bestStreak: 6, week: '0110111', createdIso: '2026-11-02' },
  { code: 'morning-walk', title: 'مشي الصباح 15 دقيقة', icon: 'walk', hue: 'hab', group: 'wake', kind: 'duration', unit: 'دقيقة', target: 15, step: 5, period: 'day', schedule: 'كل يوم', outcome: 'O1', goalRef: 'g-o1-2', strength: 47, streak: 0, bestStreak: 5, week: '1101100', createdIso: '2026-10-31' },
  { code: 'english-min', title: 'دقائق الإنجليزية', icon: 'lang', hue: 'foc', group: 'day', kind: 'duration', unit: 'دقيقة', target: 30, step: 5, period: 'day', schedule: 'كل يوم', outcome: 'O3', goalRef: 'g-o3-1', identity: 'من يتكلم الإنجليزية كل يوم', cue: 'بعد العودة من العمل', strength: 77, streak: 2, bestStreak: 18, week: '111011t', createdIso: '2026-09-16' },
  { code: 'english-talk', title: 'جلسة محادثة إنجليزية', icon: 'head', hue: 'foc', group: 'day', kind: 'count', unit: 'جلسة', target: 3, step: 1, period: 'week', schedule: '3 مرات في الأسبوع', outcome: 'O3', goalRef: 'g-o3-2', strength: 58, streak: 2, bestStreak: 4, week: '1-0-1-t', createdIso: '2026-10-31' },
  { code: 'vocab', title: 'مراجعة 20 بطاقة مفردات', icon: 'layers', hue: 'foc', group: 'day', kind: 'count', unit: 'بطاقة', target: 20, step: 5, period: 'day', schedule: 'كل يوم', outcome: 'O3', goalRef: 'g-o3-1', strength: 70, streak: 2, bestStreak: 11, week: '1110111', createdIso: '2026-11-01' },
  { code: 'read-20', title: 'قراءة 20 دقيقة', icon: 'book', hue: 'hab', group: 'day', kind: 'duration', unit: 'دقيقة', target: 20, step: 5, period: 'day', schedule: 'كل يوم', outcome: 'O5', goalRef: 'g-o5-1', cue: 'بعد الغداء', strength: 72, streak: 0, bestStreak: 14, week: '101110p', createdIso: '2026-09-16' },
  { code: 'walk-30', title: 'مشي 30 دقيقة', icon: 'walk', hue: 'hab', group: 'day', kind: 'duration', unit: 'دقيقة', target: 30, step: 5, period: 'day', schedule: 'كل يومين', outcome: 'O1', goalRef: 'g-o1-2', strength: 61, streak: 0, bestStreak: 7, week: '1-1-0-t', createdIso: '2026-09-16' },
  { code: 'no-soda', title: 'بلا مشروبات غازية', icon: 'leaf', hue: 'hab', group: 'day', kind: 'abstain', unit: 'مرة', target: 0, period: 'day', schedule: 'كل يوم', outcome: 'O1', strength: 84, streak: 1, bestStreak: 19, week: '1111011', createdIso: '2026-09-16' },
  { code: 'evening-journal', title: 'يومية المساء', icon: 'pen', hue: 'moo', group: 'night', kind: 'boolean', unit: 'مرة', target: 1, period: 'day', schedule: 'كل يوم', outcome: 'O8', goalRef: 'g-o8-2', strength: 79, streak: 2, bestStreak: 12, week: '111011t', createdIso: '2026-10-31' },
  { code: 'breath-sleep', title: 'تنفّس للنوم 5 دقائق', icon: 'wind', hue: 'bre', group: 'night', kind: 'count', unit: 'جلسة', target: 1, step: 1, period: 'day', schedule: 'كل يوم', outcome: 'O2', goalRef: 'g-o2-1', strength: 63, streak: 3, bestStreak: 8, week: '1101110', createdIso: '2026-10-31' },
  { code: 'plan-tomorrow', title: 'قائمة الغد في 3 أسطر', icon: 'list', hue: 'foc', group: 'night', kind: 'boolean', unit: 'مرة', target: 1, period: 'day', schedule: 'كل يوم', outcome: 'O7', goalRef: 'g-o7-1', cue: 'بعد يومية المساء', strength: 66, streak: 4, bestStreak: 10, week: '1011110', createdIso: '2026-09-16' },
  { code: 'sleep-12', title: 'نوم قبل منتصف الليل', icon: 'moon', hue: 'hab', group: 'night', kind: 'boolean', unit: 'مرة', target: 1, period: 'day', schedule: 'كل يوم', outcome: 'O2', goalRef: 'g-o2-1', strength: 52, streak: 0, bestStreak: 6, week: '0101101', createdIso: '2026-10-31' },
]

/** The short name of each habit where a row has room for a word only (the week grid's names: the
 *  board's «الماء، التنفّس، الإنجليزية…»). The habits page, the gallery and the home page share it. */
export const HABIT_SHORT: Record<string, string> = {
  water: 'الماء', 'breath-slow': 'التنفّس', meditate: 'التأمل', 'morning-journal': 'الصباح', visualize: 'التخيّل',
  'morning-walk': 'مشي باكر', 'english-min': 'الإنجليزية', 'english-talk': 'المحادثة', vocab: 'المفردات', 'read-20': 'القراءة',
  'walk-30': 'المشي', 'no-soda': 'بلا غازيات', 'evening-journal': 'المساء', 'breath-sleep': 'تنفّس ليلي',
  'plan-tomorrow': 'قائمة الغد', 'sleep-12': 'النوم', 'cold-shower': 'حمّام بارد',
}

/** An archived habit, for the habits page filters (status = archived). */
export const ARCHIVED_HABITS: Habit[] = [
  { code: 'cold-shower', title: 'حمّام بارد', icon: 'drop', hue: 'hab', group: 'wake', kind: 'boolean', unit: 'مرة', target: 1, period: 'day', schedule: 'كل يوم', strength: 20, streak: 0, bestStreak: 3, week: '-------', createdIso: '2026-10-31', archived: true },
]

export interface HabitToday {
  state: HabitDayState
  /** The value logged today (minutes, sessions, cards). */
  value: number
  /** «6:10» when done */
  at?: string
  /** An abstain habit: a slip was logged today. */
  slipped?: boolean
}

/** The state of each habit at each of the three moments of the mock. The store starts from here and
 *  resets when the time of day changes. */
export const HABIT_TODAY: Record<TimeOfDay, Record<string, HabitToday>> = {
  morning: {
    water: { state: 'done', value: 1, at: '6:10' },
    'breath-slow': { state: 'pending', value: 1, at: '6:20' },
    meditate: { state: 'done', value: 10, at: '7:30' },
    'morning-journal': { state: 'due', value: 0 },
    visualize: { state: 'due', value: 0 },
    'morning-walk': { state: 'skipped', value: 0 },
    'english-min': { state: 'due', value: 0 },
    'english-talk': { state: 'due', value: 0 },
    vocab: { state: 'due', value: 0 },
    'read-20': { state: 'due', value: 0 },
    'walk-30': { state: 'due', value: 0 },
    'no-soda': { state: 'due', value: 0 },
    'evening-journal': { state: 'due', value: 0 },
    'breath-sleep': { state: 'due', value: 0 },
    'plan-tomorrow': { state: 'due', value: 0 },
    'sleep-12': { state: 'due', value: 0 },
  },
  day: {
    water: { state: 'done', value: 1, at: '6:10' },
    'breath-slow': { state: 'done', value: 1, at: '6:20' },
    meditate: { state: 'done', value: 10, at: '7:30' },
    'morning-journal': { state: 'done', value: 1, at: '7:52' },
    visualize: { state: 'done', value: 1, at: '8:05' },
    'morning-walk': { state: 'skipped', value: 0 },
    'english-min': { state: 'due', value: 10 },
    'english-talk': { state: 'due', value: 0 },
    vocab: { state: 'done', value: 20, at: '12:40' },
    'read-20': { state: 'pending', value: 20, at: '1:05' },
    'walk-30': { state: 'due', value: 0 },
    'no-soda': { state: 'due', value: 0 },
    'evening-journal': { state: 'due', value: 0 },
    'breath-sleep': { state: 'due', value: 0 },
    'plan-tomorrow': { state: 'due', value: 0 },
    'sleep-12': { state: 'due', value: 0 },
  },
  evening: {
    water: { state: 'done', value: 1, at: '6:10' },
    'breath-slow': { state: 'done', value: 1, at: '6:20' },
    meditate: { state: 'done', value: 10, at: '7:30' },
    'morning-journal': { state: 'done', value: 1, at: '7:52' },
    visualize: { state: 'done', value: 1, at: '8:05' },
    'morning-walk': { state: 'skipped', value: 0 },
    'english-min': { state: 'done', value: 30, at: '5:40' },
    'english-talk': { state: 'done', value: 1, at: '6:15' },
    vocab: { state: 'done', value: 20, at: '12:40' },
    'read-20': { state: 'done', value: 20, at: '1:05' },
    'walk-30': { state: 'due', value: 15 },
    'no-soda': { state: 'due', value: 0 },
    'evening-journal': { state: 'due', value: 0 },
    'breath-sleep': { state: 'due', value: 0 },
    'plan-tomorrow': { state: 'done', value: 1, at: '8:50' },
    'sleep-12': { state: 'due', value: 0 },
  },
}

/** Week progress of a weekly habit (english-talk): done so far this week. */
export const WEEK_PROGRESS: Record<string, number> = { 'english-talk': 1 }

/** The current group at each moment of the mock (02-ia §2.5). */
export const CURRENT_GROUP: Record<TimeOfDay, HabitGroup> = { morning: 'wake', day: 'day', evening: 'night' }

/** Habit history: 12 weeks of daily completion levels 0–4 (oldest first), for the heatmap and the
 *  month calendar. Deterministic. */
export function habitHistory(weeks = 12, seed = 7): number[][] {
  let s = seed
  const rnd = () => ((s = (s * 9301 + 49297) % 233280), s / 233280)
  const out: number[][] = []
  for (let w = 0; w < weeks; w++) {
    const col: number[] = []
    for (let d = 0; d < 7; d++) {
      if (w === weeks - 1 && d > 0) { col.push(-1); continue } // future
      const base = w === 2 || w === 3 ? 1.4 : 2.6
      col.push(Math.max(0, Math.min(4, Math.round(base + (rnd() - 0.35) * 2.6))))
    }
    out.push(col)
  }
  return out
}

/** November 2026 so far: 2 all habits, 1 some, 0 none. Day 1 is a Sunday. */
export const NOVEMBER_MARKS = [2, 2, 1, 2, 1, 2, 2, 1, 2, 0, 2, 1, 2, 2, 1]

export const HABIT_WEEK_STATS = { rate: 74, logs: 31, bestStreak: 12, perfectDays: 3, due: 42, done: 31 }
export const HABIT_MONTH_STATS = { rate: 72, bestStreak: 12, perfectDays: 5 }

/** The 7-day completion of every day, oldest first (the rings of the week strip), in %. */
export const WEEK_COMPLETION = [88, 75, 62, 94, 50, 81, 0]

/* ---------- المخرجات والأهداف والمحطات والمهام ---------- */
export type PaceStatus = 'on' | 'behind' | 'ahead' | 'not-started' | 'done'
export const PACE_WORD: Record<PaceStatus, string> = {
  on: 'على الوتيرة', behind: 'متأخر', ahead: 'متقدّم', 'not-started': 'لم يبدأ', done: 'منجز',
}
export const PACE_HUE: Record<PaceStatus, Hue> = { on: 'hab', behind: 'late', ahead: 'foc', 'not-started': 'ink', done: 'hab' }

/** The four domains, named as the owner asked (A8, R15): «المهني، الصحي، النفسي، العلمي», in that
 *  order. The twelve outcomes map onto them by the research's split (feature-coverage.md, gap 7: المهني
 *  O4 O5, الصحي O1, النفسي O2, العلمي O6 O7) and the other six by their titles: O3 (English) and O10
 *  (interface design) are career skills → المهني; O9 (family time) and O11 (daily calm) → النفسي; O8
 *  (regular writing) and O12 (a yearly learning trip) → العلمي. Since 2026-11-16 a domain is optional and
 *  editable: `Outcome.domain` is only the SEED of data/domains.ts; every grouping and count reads that store
 *  (`domainGroups`, `domainTitleOf`), never this field. */
export type Domain = 'career' | 'health' | 'mind' | 'science'
export const DOMAINS: { key: Domain; title: string; icon: IconName; hue: Hue }[] = [
  { key: 'career', title: 'المهني', icon: 'target', hue: 'moo' },
  { key: 'health', title: 'الصحي', icon: 'heart', hue: 'hab' },
  { key: 'mind', title: 'النفسي', icon: 'leaf', hue: 'bre' },
  { key: 'science', title: 'العلمي', icon: 'book', hue: 'foc' },
]

export interface Outcome {
  code: string // O1..O12, always shown with its name
  title: string
  /** The seed of the outcome's domain. Read by data/domains.ts only: the live value (changed, or «بلا مجال») is
   *  `domainKeyOf(code)` there. */
  domain: Domain
  /** Progress against what is required by today, in % (100 = exactly on pace). */
  pace: number
  status: PaceStatus
  /** «متأخر: الوحدة الثالثة» */
  statusNote?: string
  /** Last 8 periods of the pace %, oldest first (sparkline). */
  spark: number[]
  /** Actual and required cumulative %, per week of the cycle so far (pace lines). */
  actual: number[]
  required: number[]
  deadline: string
  horizon: 'cycle' | 'year' | 'five-years'
  startsInCycle?: number
}

export const OUTCOMES: Outcome[] = [
  { code: 'O1', title: 'لياقة ثابتة', domain: 'health', pace: 82, status: 'on', spark: [60, 62, 66, 64, 70, 74, 79, 82], actual: [0, 5, 11, 15, 19], required: [0, 5, 10, 14, 19], deadline: '2031-12-31', horizon: 'five-years' },
  { code: 'O2', title: 'نوم قبل منتصف الليل', domain: 'mind', pace: 64, status: 'behind', statusNote: 'متأخر قليلاً', spark: [70, 72, 69, 66, 68, 63, 62, 64], actual: [0, 4, 8, 11, 13], required: [0, 5, 10, 14, 19], deadline: '2027-06-30', horizon: 'year' },
  { code: 'O3', title: 'الإنجليزية بمستوى متقدّم', domain: 'career', pace: 71, status: 'on', spark: [38, 42, 47, 45, 55, 60, 66, 71], actual: [0, 6, 12, 17, 21], required: [0, 5, 10, 14, 19], deadline: '2028-12-31', horizon: 'five-years' },
  { code: 'O4', title: 'شهادة تحليل البيانات', domain: 'career', pace: 38, status: 'behind', statusNote: 'متأخر: الوحدة الثالثة', spark: [52, 50, 49, 47, 44, 42, 40, 38], actual: [0, 4, 7, 9, 10], required: [0, 6, 12, 18, 24], deadline: '2027-03-31', horizon: 'year' },
  { code: 'O5', title: 'قراءة 24 كتاباً في السنة', domain: 'career', pace: 112, status: 'ahead', spark: [80, 86, 90, 95, 98, 104, 108, 112], actual: [0, 7, 13, 19, 26], required: [0, 5, 11, 16, 22], deadline: '2027-10-31', horizon: 'year' },
  { code: 'O6', title: 'مشروع جانبي منشور', domain: 'science', pace: 55, status: 'on', spark: [20, 26, 30, 34, 40, 46, 50, 55], actual: [0, 4, 9, 13, 17], required: [0, 4, 9, 13, 17], deadline: '2027-12-31', horizon: 'year' },
  { code: 'O7', title: 'تركيز عميق أسبوعي', domain: 'science', pace: 68, status: 'on', spark: [40, 46, 44, 52, 58, 55, 63, 68], actual: [0, 5, 10, 14, 18], required: [0, 5, 10, 14, 19], deadline: '2031-12-31', horizon: 'five-years' },
  { code: 'O8', title: 'كتابة أسبوعية منتظمة', domain: 'science', pace: 47, status: 'behind', spark: [58, 55, 57, 52, 50, 49, 46, 47], actual: [0, 4, 7, 10, 12], required: [0, 5, 10, 14, 19], deadline: '2028-06-30', horizon: 'five-years' },
  { code: 'O9', title: 'وقت أسبوعي مع العائلة', domain: 'mind', pace: 120, status: 'ahead', spark: [90, 96, 100, 104, 108, 112, 116, 120], actual: [0, 7, 13, 19, 24], required: [0, 5, 10, 14, 19], deadline: '2031-12-31', horizon: 'five-years' },
  { code: 'O10', title: 'مهارة تصميم الواجهات', domain: 'career', pace: 60, status: 'on', spark: [30, 34, 40, 42, 48, 52, 57, 60], actual: [0, 4, 9, 13, 17], required: [0, 5, 9, 14, 18], deadline: '2029-12-31', horizon: 'five-years' },
  { code: 'O11', title: 'هدوء يومي بالتأمل والتنفّس', domain: 'mind', pace: 77, status: 'on', spark: [58, 62, 66, 64, 70, 72, 75, 77], actual: [0, 5, 10, 15, 19], required: [0, 5, 10, 14, 19], deadline: '2031-12-31', horizon: 'five-years' },
  { code: 'O12', title: 'رحلة تعلّم سنوية', domain: 'science', pace: 0, status: 'not-started', statusNote: 'تبدأ في الدورة 3', spark: [], actual: [], required: [], deadline: '2027-09-30', horizon: 'year', startsInCycle: 3 },
]

/** The whole cycle's pace, from the started outcomes' lines (the mean cumulative % by today, actual
 *  against required): 18% against 19%, a little behind. The counts are the outcomes' statuses. */
export const CYCLE_PACE = (() => {
  const started = OUTCOMES.filter((o) => o.actual.length > 1)
  const last = (k: 'actual' | 'required') => Math.round(started.reduce((a, o) => a + o[k][o[k].length - 1], 0) / started.length)
  const count = (s: PaceStatus) => OUTCOMES.filter((o) => o.status === s).length
  return { pace: last('actual'), required: last('required'), onTrack: count('on'), behind: count('behind'), ahead: count('ahead'), notStarted: count('not-started'), outcomes: OUTCOMES.length, goals: 26 }
})()

export interface Milestone { id: string; title: string; dueIso: string; dueLabel: string; done: boolean; late?: string }
/** A one-time task (features round, N3): free, or a step toward ONE goal (R7). Lives in data/tasks.ts
 *  (seeded from TASKS below); the goal page, the tasks page and home read it there. No priority, no
 *  repeat, no subtasks, no reminder in this round (R11). */
export interface Task {
  id: string
  title: string
  /** ISO day «2026-11-15»; undefined = «بلا موعد». (It replaces the display string `dueLabel`.) */
  due?: string
  /** minutes, 5–480; the form offers 15/30/60/90/120 */
  estimateMin?: number
  /** the goal it is a step toward; undefined = a free task */
  goalRef?: string
  note?: string
  done: boolean
  /** the ISO day it was ticked; cleared when reopened */
  doneAt?: string
  createdIso: string
  /** ticked offline, waiting to be sent («بانتظار الإرسال») */
  pending?: boolean
}
export interface Goal {
  ref: string
  outcome: string
  title: string
  /** «3 من 6 وحدات» */
  measure: string
  current: number
  target: number
  unit: string
  status: PaceStatus
  deadline: string
  deadlineLabel: string
  milestones: Milestone[]
  /* (features round) `tasks` and `habits` are no longer stored on a goal: a goal's tasks are
     tasksOfGoal(ref) in data/tasks.ts and its habits habitsOfGoal(ref) in data/links.ts, read live. */
  /** «معلّق»: waiting for its change to be saved to the plan. */
  pendingEdit?: boolean
  /** Edit log: value before and after. */
  log: { at: string; field: string; before: string; after: string }[]
}

function goalsFor(o: Outcome, items: [string, number, number, string][]): Goal[] {
  return items.map(([title, current, target, unit], i) => ({
    ref: `g-${o.code.toLowerCase()}-${i + 1}`,
    outcome: o.code,
    title,
    measure: `${current} من ${target} ${unit}`,
    current, target, unit,
    status: o.status === 'not-started' ? 'not-started' : i === 0 ? o.status : 'on',
    deadline: o.deadline,
    deadlineLabel: i === 0 ? 'نهاية الدورة' : 'مارس 2027',
    milestones: [],
    log: [],
  }))
}

export const GOALS: Goal[] = [
  ...goalsFor(OUTCOMES[0], [['ثلاث حصص رياضة كل أسبوع', 10, 36, 'حصة'], ['مشي 150 دقيقة أسبوعياً', 9, 12, 'أسبوع']]),
  ...goalsFor(OUTCOMES[1], [['نوم قبل 12:00 خمس ليالٍ في الأسبوع', 8, 20, 'ليلة']]),
  ...goalsFor(OUTCOMES[2], [['إنهاء المستوى الرابع', 3, 6, 'وحدات'], ['24 جلسة محادثة', 7, 24, 'جلسة'], ['اختبار تحديد المستوى', 0, 1, 'اختبار']]),
  ...goalsFor(OUTCOMES[3], [['إنهاء الدورة التدريبية', 2, 8, 'وحدات'], ['مشروع تطبيقي واحد', 0, 1, 'مشروع'], ['اجتياز الاختبار', 0, 1, 'اختبار']]),
  ...goalsFor(OUTCOMES[4], [['قراءة 6 كتب في الدورة', 2, 6, 'كتب'], ['ملخص لكل كتاب', 2, 6, 'ملخص']]),
  ...goalsFor(OUTCOMES[5], [['صفحة أولى منشورة', 0, 1, 'صفحة'], ['عشرة مستخدمين تجريبيين', 3, 10, 'مستخدم'], ['خطة الإطلاق', 1, 1, 'خطة']]),
  ...goalsFor(OUTCOMES[6], [['10 ساعات تركيز عميق أسبوعياً', 7, 10, 'ساعات'], ['جلسة تخطيط كل أحد', 2, 12, 'جلسة']]),
  ...goalsFor(OUTCOMES[7], [['مقال كل أسبوعين', 1, 6, 'مقال'], ['يومية مساء 6 أيام أسبوعياً', 14, 72, 'يوماً']]),
  ...goalsFor(OUTCOMES[8], [['نشاط عائلي أسبوعي', 3, 12, 'نشاط'], ['رحلة قصيرة كل فصل', 1, 1, 'رحلة']]),
  ...goalsFor(OUTCOMES[9], [['دورة أساسيات التصميم', 4, 10, 'دروس'], ['ثلاث دراسات حالة', 1, 3, 'دراسة']]),
  ...goalsFor(OUTCOMES[10], [['تأمل 10 دقائق يومياً', 13, 84, 'يوماً'], ['تنفّس قبل النوم', 11, 84, 'يوماً']]),
  ...goalsFor(OUTCOMES[11], [['اختيار وجهة الرحلة', 0, 1, 'قرار'], ['خطة الرحلة وميزانيتها', 0, 1, 'خطة']]),
]

// Milestones and tasks on a few goals, with the two late ones used by the home page.
const g = (ref: string) => GOALS.find((x) => x.ref === ref)!
g('g-o3-3').milestones = [{ id: 'm-o3-placement', title: 'اختبار تحديد المستوى', dueIso: '2026-11-14', dueLabel: 'أمس', done: false, late: `${lateWord(1)} عن موعدها` }]
g('g-o3-1').milestones = [
  { id: 'm-o3-u3', title: 'الوحدة الثالثة', dueIso: '2026-11-08', dueLabel: '8 نوفمبر', done: true },
  { id: 'm-o3-u4', title: 'الوحدة الرابعة', dueIso: '2026-11-29', dueLabel: '29 نوفمبر', done: false },
]
g('g-o4-1').milestones = [
  { id: 'm-o4-u2', title: 'الوحدة الثانية من دورة تحليل البيانات', dueIso: '2026-11-05', dueLabel: '5 نوفمبر', done: true },
  { id: 'm-o4-u3', title: 'الوحدة الثالثة من دورة تحليل البيانات', dueIso: '2026-11-12', dueLabel: '12 نوفمبر', done: false, late: 'متأخرة 3 أيام عن موعدها' },
  { id: 'm-o4-u4', title: 'الوحدة الرابعة', dueIso: '2026-11-26', dueLabel: '26 نوفمبر', done: false },
]
g('g-o4-1').pendingEdit = true
g('g-o4-1').log = [{ at: '12 نوفمبر', field: 'الموعد', before: '5 نوفمبر', after: '12 نوفمبر' }]
g('g-o8-1').milestones = [{ id: 'm-o8-draft', title: 'مسودة المقال الأول', dueIso: '2026-11-18', dueLabel: '18 نوفمبر', done: false }]
g('g-o6-1').milestones = [{ id: 'm-o6-page', title: 'نشر الصفحة الأولى للمشروع', dueIso: '2026-11-21', dueLabel: '21 نوفمبر', done: false }]
g('g-o6-1').pendingEdit = true
g('g-o5-1').pendingEdit = true

/** The milestones that are not on a goal above (the goals group's timeline, due list and tables, and the
 *  home page's active goals). Moved here from pages/goals/mock-extra.ts (features round) so every page
 *  reads one list; the goals group re-exports it as EXTRA_MILESTONES. */
export interface MoreMilestone { id: string; goal: string; title: string; dueIso: string; done: boolean; criterion?: string; evidence?: string }
export const MORE_MILESTONES: MoreMilestone[] = [
  { id: 'm-o1-base', goal: 'g-o1-1', title: 'قياس خط الأساس', dueIso: '2026-11-05', done: true, evidence: 'جدول القياس الأول' },
  { id: 'm-o1-plan', goal: 'g-o1-1', title: 'مراجعة جدول التمرين', dueIso: '2027-01-20', done: false, criterion: 'جدول مكتوب لثلاث حصص أسبوعية' },
  { id: 'm-o1-year', goal: 'g-o1-2', title: 'سنة لياقة كاملة', dueIso: '2027-10-31', done: false },
  { id: 'm-o2-two', goal: 'g-o2-1', title: 'أسبوعان متتاليان قبل 12:00', dueIso: '2026-12-06', done: false },
  { id: 'm-o3-l5', goal: 'g-o3-1', title: 'المستوى الخامس', dueIso: '2027-04-10', done: false },
  { id: 'm-o3-adv', goal: 'g-o3-3', title: 'اختبار المستوى المتقدّم', dueIso: '2028-11-30', done: false },
  { id: 'm-o4-proj', goal: 'g-o4-2', title: 'تسليم المشروع التطبيقي', dueIso: '2027-01-31', done: false, criterion: 'مشروع منشور بملف شرح' },
  { id: 'm-o4-exam', goal: 'g-o4-3', title: 'موعد الاختبار', dueIso: '2027-03-20', done: false },
  { id: 'm-o5-b3', goal: 'g-o5-1', title: 'الكتاب الثالث', dueIso: '2026-11-30', done: false },
  { id: 'm-o5-b4', goal: 'g-o5-1', title: 'الكتاب الرابع', dueIso: '2026-12-28', done: false },
  { id: 'm-o6-plan', goal: 'g-o6-3', title: 'خطة الإطلاق مكتوبة', dueIso: '2026-11-01', done: true, evidence: 'صفحة الخطة' },
  { id: 'm-o6-users', goal: 'g-o6-2', title: 'خمسة مستخدمين تجريبيين', dueIso: '2026-12-15', done: false },
  { id: 'm-o6-v1', goal: 'g-o6-1', title: 'الإصدار الأول', dueIso: '2027-12-15', done: false },
  { id: 'm-o7-10h', goal: 'g-o7-1', title: 'أسبوع بعشر ساعات تركيز', dueIso: '2026-11-22', done: false },
  { id: 'm-o7-two', goal: 'g-o7-2', title: 'مراجعة سنتين من التركيز', dueIso: '2028-10-31', done: false },
  { id: 'm-o8-a2', goal: 'g-o8-1', title: 'المقال الثاني', dueIso: '2026-12-02', done: false },
  { id: 'm-o9-trip', goal: 'g-o9-2', title: 'رحلة الفصل الأول', dueIso: '2026-11-10', done: true, evidence: 'صور الرحلة' },
  { id: 'm-o9-big', goal: 'g-o9-1', title: 'رحلة عائلية كبيرة', dueIso: '2030-06-15', done: false },
  { id: 'm-o10-l5', goal: 'g-o10-1', title: 'الدرس الخامس', dueIso: '2026-11-25', done: false },
  { id: 'm-o10-cs2', goal: 'g-o10-2', title: 'دراسة الحالة الثانية', dueIso: '2027-02-14', done: false },
  { id: 'm-o10-port', goal: 'g-o10-2', title: 'ملف أعمال منشور', dueIso: '2029-10-01', done: false },
  { id: 'm-o11-month', goal: 'g-o11-1', title: 'شهر متصل من التأمل', dueIso: '2026-12-01', done: false },
  { id: 'm-o11-five', goal: 'g-o11-2', title: 'خمس سنوات من الهدوء', dueIso: '2031-12-01', done: false },
  { id: 'm-o12-dest', goal: 'g-o12-1', title: 'اختيار الوجهة', dueIso: '2027-06-01', done: false },
  { id: 'm-o12-plan', goal: 'g-o12-2', title: 'خطة الرحلة وميزانيتها', dueIso: '2027-08-15', done: false },
]

/** Every milestone of the plan, the goals' own and the ones above: id, goal, title, due, done. */
export const ALL_MILESTONES: MoreMilestone[] = [
  ...GOALS.flatMap((x) => x.milestones.map((m) => ({ id: m.id, goal: x.ref, title: m.title, dueIso: m.dueIso, done: m.done }))),
  ...MORE_MILESTONES,
]

/* ---------- المهام (features round, N3) ----------
   The one-time tasks, ONE list (data/tasks.ts starts from it): the six tasks that lived on goals
   (t-1, t-2, t-3 on g-o4-1; t-o6-1, t-o6-2 on g-o6-1; t-o3-1 on g-o3-1) with ISO dates, and new ones so
   every section of the tasks page has rows: 2 overdue (one on g-o3-3, one free), 3 today, 1 tomorrow,
   2 more this week, 1 later, 2 without a date, 3 done. Neutral text, dates from today 15 November. */
export const TASKS: Task[] = [
  { id: 't-late-1', title: 'مراجعة نموذج اختبار تحديد المستوى', due: '2026-11-13', estimateMin: 30, goalRef: 'g-o3-3', done: false, createdIso: '2026-11-08' },
  { id: 't-late-2', title: 'تجديد اشتراك المكتبة', due: '2026-11-12', estimateMin: 15, done: false, createdIso: '2026-11-05', note: 'من الموقع أو عند المكتب.' },
  { id: 't-2', title: 'حل تمارين الوحدة الثالثة', due: '2026-11-15', estimateMin: 45, goalRef: 'g-o4-1', done: false, createdIso: '2026-11-10' },
  { id: 't-today-2', title: 'إرسال ملاحظات الأسبوع إلى المرشد', due: '2026-11-15', estimateMin: 30, done: false, createdIso: '2026-11-13' },
  { id: 't-today-3', title: 'ترتيب ملفات الدورة في مجلد واحد', due: '2026-11-15', estimateMin: 15, goalRef: 'g-o4-1', done: false, createdIso: '2026-11-14' },
  { id: 't-o6-2', title: 'اختيار صورة الغلاف', due: '2026-11-16', estimateMin: 30, goalRef: 'g-o6-1', done: false, createdIso: '2026-11-09' },
  { id: 't-o8-1', title: 'قائمة مراجع المقال الأول', due: '2026-11-17', estimateMin: 60, goalRef: 'g-o8-1', done: false, createdIso: '2026-11-11' },
  { id: 't-o3-1', title: 'حل تمارين الوحدة الرابعة', due: '2026-11-20', estimateMin: 60, goalRef: 'g-o3-1', done: false, createdIso: '2026-11-08' },
  { id: 't-o10-1', title: 'اختيار موضوع دراسة الحالة الثانية', due: '2026-11-28', estimateMin: 30, goalRef: 'g-o10-2', done: false, createdIso: '2026-11-12' },
  { id: 't-3', title: 'تلخيص المفاهيم في صفحة', goalRef: 'g-o4-1', done: false, createdIso: '2026-11-10', note: 'بعد إنهاء التمارين: صفحة واحدة لا أكثر.' },
  { id: 't-free-1', title: 'أفكار لعطلة نهاية الشهر', done: false, createdIso: '2026-11-06' },
  { id: 't-1', title: 'مشاهدة دروس الوحدة الثالثة', due: '2026-11-12', goalRef: 'g-o4-1', done: true, doneAt: '2026-11-12', createdIso: '2026-11-05' },
  { id: 't-o6-1', title: 'كتابة نص الصفحة الأولى', due: '2026-11-13', goalRef: 'g-o6-1', done: true, doneAt: '2026-11-13', createdIso: '2026-11-03' },
  { id: 't-done-3', title: 'تحديث قائمة القراءة', due: '2026-11-15', estimateMin: 15, done: true, doneAt: '2026-11-15', createdIso: '2026-11-14' },
]

/** «تعديلات معلّقة»: changes waiting to be written to the plan. */
export const PENDING_EDITS = [
  { goal: 'g-o4-1', field: 'الموعد', before: '5 نوفمبر', after: '12 نوفمبر', at: 'أمس 9:12 مساءً' },
  { goal: 'g-o6-1', field: 'الهدف', before: 'خمسة مستخدمين', after: 'عشرة مستخدمين', at: '13 نوفمبر' },
  { goal: 'g-o5-1', field: 'الحالة', before: 'جارٍ', after: 'منجز جزئياً', at: '12 نوفمبر' },
]

/** «الأقرب استحقاقاً»: the next seven days (and yesterday's late one). */
export const DUE_SOON = [
  { title: 'اختبار تحديد المستوى', outcome: 'O3', day: 'أمس', month: '', note: lateWord(1), hue: 'late' as Hue, goal: 'g-o3-3' },
  { title: 'مسودة المقال الأول', outcome: 'O8', day: '18', month: 'نوفمبر', note: 'بعد 3 أيام', hue: 'moo' as Hue, goal: 'g-o8-1' },
  { title: 'نشر الصفحة الأولى للمشروع', outcome: 'O6', day: '21', month: 'نوفمبر', note: 'بعد 6 أيام', hue: 'foc' as Hue, goal: 'g-o6-1' },
]

/* ---------- المتأخر وغير المنجز (الرئيسية) ---------- */
/** 'task' (features round): an overdue task joins the late list; the home page builds those rows live
 *  from data/tasks.ts (overdueTasks), not from a static item here. */
export type LateKind = 'milestone' | 'goal_pace' | 'habit' | 'task'
export interface LateItem {
  id: string
  kind: LateKind
  title: string
  /** The impact sentence, kept as in the app. */
  note: string
  outcome?: string
  /** A milestone or goal: the goal it links to. A habit: its code (the row can tick it). */
  goal?: string
  habit?: string
  /** A task: its id (the row links to the tasks page). */
  task?: string
  /** Days past the due date (0: a pace item without a date): the late lists show the most late first. */
  lateDays?: number
}
export const LATE_ITEMS: LateItem[] = [
  { id: 'late-1', kind: 'milestone', title: 'اختبار تحديد المستوى', note: `${lateWord(1)} عن موعدها`, outcome: 'O3', goal: 'g-o3-3', lateDays: 1 },
  { id: 'late-2', kind: 'milestone', title: 'الوحدة الثالثة من دورة تحليل البيانات', note: `${lateWord(3)} عن موعدها`, outcome: 'O4', goal: 'g-o4-1', lateDays: 3 },
  { id: 'late-3', kind: 'habit', title: 'جلسة محادثة إنجليزية', note: 'دون وتيرة الأسبوع: 1 من 3', outcome: 'O3', habit: 'english-talk', lateDays: 0 },
]

/* ---------- التركيز ---------- */
export interface FocusPlan { id: string; title: string; minutes: number; goal?: string; favorite: boolean; kind: 'deep' | 'light' }
export const FOCUS_PLANS: FocusPlan[] = [
  { id: 'fp-write', title: 'كتابة عميقة', minutes: 50, goal: 'g-o8-1', favorite: true, kind: 'deep' },
  { id: 'fp-vocab', title: 'مراجعة المفردات', minutes: 25, goal: 'g-o3-1', favorite: true, kind: 'light' },
  { id: 'fp-course', title: 'دورة تحليل البيانات', minutes: 45, goal: 'g-o4-1', favorite: true, kind: 'deep' },
  { id: 'fp-design', title: 'تمرين تصميم واجهة', minutes: 40, goal: 'g-o10-1', favorite: false, kind: 'deep' },
]
/** The two ready templates of the real app (focus/calc.ts), one tap each. */
export const FOCUS_TEMPLATES = [
  { id: 'tpl-morning', title: 'جلسة صباحية', minutes: 25 },
  { id: 'tpl-deep', title: 'عمل عميق', minutes: 90 },
]
export const FOCUS_DURATIONS = [25, 50, 90]
/** Today's focus minutes at each moment, against the planned target. */
export const FOCUS_TODAY: Record<TimeOfDay, { minutes: number; target: number; sessions: number }> = {
  morning: { minutes: 0, target: 120, sessions: 0 },
  day: { minutes: 50, target: 120, sessions: 1 },
  evening: { minutes: 95, target: 120, sessions: 2 },
}
/** The focus score of yesterday (an estimate from the sessions) and its week. */
export const FOCUS_SCORE = { yesterday: 72, weekHigh: 88, weekLow: 41, weekAvg: 69, week: [64, 88, 41, 70, 75, 72, 0] }
export const FOCUS_DEPTH = [
  { label: 'عميق', pct: 58, dur: '4 س 10 د', hue: 'foc' as Hue },
  { label: 'متوسط', pct: 30, dur: '2 س 10 د', hue: 'bre' as Hue },
  { label: 'متقطّع', pct: 12, dur: '50 د', hue: 'moo' as Hue },
]
export const FOCUS_WEEK_TOTAL = '7 س 10 د'
/** Focus minutes by hour today (8:00 to 22:00), for the hours chart. */
export const FOCUS_HOURS = [0, 25, 25, 0, 0, 0, 0, 0, 0, 30, 15, 0, 0, 0, 0]
export const FOCUS_SESSIONS = [
  { id: 's-1', plan: 'كتابة عميقة', start: '9:00', minutes: 50, planned: 50, rating: 4, depth: 'عميق' },
  { id: 's-2', plan: 'مراجعة المفردات', start: '5:10', minutes: 45, planned: 25, rating: 3, depth: 'متوسط' },
]
export const FOCUS_BLOCKS = [
  { id: 'b-1', title: 'كتلة الصباح', from: '9:00', to: '11:00' },
  { id: 'b-2', title: 'كتلة المساء', from: '5:00', to: '6:00' },
]
// (no paused sessions: the real app has no pause; a session runs, overflows, or ends)

/* ---------- التنفّس ---------- */
/** How strongly the published research supports a method, in plain words (research/breathing.md §2).
 *  `level` is the verdict as the research words it; `text` says what it rests on. */
export interface BreathEvidence { level: string; text: string }
/** One of the FIVE fixed methods (features round N5; the fifth, cyclic sighing, by the owner's decision of
 *  2026-11-16). Nothing about a method is chosen by the user: the phases in real seconds (a phase of 0 does
 *  not exist), the whole cycles of its session, its words and its evidence are fixed here. `holds` is true
 *  when a breath is held (R3). */
export interface BreathMethod {
  id: string
  title: string
  /** the phases, in seconds: inhale, (a second short inhale), hold, exhale, hold */
  inhale: number
  /** cyclic sighing only: the second, short inhale that tops the lungs up, right after the first */
  inhale2?: number
  holdIn: number
  exhale: number
  holdOut: number
  /** breaths a minute, as the research states it (60 ÷ the cycle) */
  perMinute: number
  /** whole cycles of the fixed session: five minutes rounded to complete cycles (30, 23, 25, 19, 16) */
  cycles: number
  icon: IconName
  /** the pace line: the phases and the breaths a minute */
  note: string
  /** when the seconds are a guide and not the study's own (cyclic sighing is self-paced): said on the card */
  guide?: string
  /** a caution of its own on the card, for a method without a hold (the full safety sentence stays under «بدء») */
  caution?: string
  /** «متى يُستعمل» */
  when: string
  /** the two-line explanation */
  about: [string, string]
  evidence: BreathEvidence
  holds: boolean
}
/** The five methods, by the strength of their evidence (the owner's order, 2026-11-16; research/breathing.md
 *  §3 for the four from the screenshots, §0.5 and §6 for cyclic sighing). Fixed pace: no screen changes a
 *  phase, a length or a ratio. The four keep exactly the pace the research tested: 4-0-6-0 (6 a minute),
 *  4-0-8-0 (5), 4-4-4-4 (3.75), 4-7-8-0 (about 3.2). Cyclic sighing is self-paced in its study (Balban et al.
 *  2023, DOI 10.1016/j.xcrm.2022.100895: «inhale slowly … inhale again once more to maximally fill their
 *  lungs … then to slowly and fully exhale», 5 minutes, no seconds). The guide here, 4 · 1 · 8 (13 s, about
 *  4.6 a minute, 23 cycles = 4:59), is a design decision (research/breathing.md §8), and its card says the
 *  seconds are a guide without giving the study any ratio. The title of the fifth wraps «4-7-8»
 *  in an isolate (U+2066 … U+2069): after Arabic letters the bidi rules turn the digits into Arabic numbers and
 *  the hyphens then reverse them («8-7-4»). */
export const BREATH_METHODS: BreathMethod[] = [
  {
    id: 'calm', title: 'التنفس الهادئ البطيء', inhale: 4, holdIn: 0, exhale: 6, holdOut: 0, perMinute: 6, cycles: 30, icon: 'wind', holds: false,
    note: 'شهيق 4 · زفير 6 · 6 أنفاس في الدقيقة',
    when: 'ممارسة يومية قصيرة، أو دقائق من التهدئة قبل النوم.',
    about: ['نحو 6 أنفاس في الدقيقة دون حبس، وهي الوتيرة الأكثر دراسةً في أبحاث التنفس البطيء.', 'قد يساعد على الاسترخاء وعلى رفع تقلّب نبضات القلب أثناء الممارسة.'],
    evidence: { level: 'قوي', text: 'في رفع تقلّب نبضات القلب أثناء الجلسة، ومتوسط في الأثر النفسي' },
  },
  {
    id: 'cyclic-sigh', title: 'التنهّد الدوري', inhale: 4, inhale2: 1, holdIn: 0, exhale: 8, holdOut: 0, perMinute: 4.6, cycles: 23, icon: 'lotus', holds: false,
    note: 'شهيق 4 · شهيق قصير 1 · زفير 8 · نحو 4.6 نفس في الدقيقة',
    guide: 'الثواني إرشادية: الشهيق الثاني أقصر من الأول، والزفير أطول من الشهيقين. والمرجع إيقاع المتنفّس نفسه.',
    when: 'ممارسة يومية قصيرة في أي وقت من النهار.',
    about: ['شهيقان متتاليان من الأنف، الثاني قصير يكمّل امتلاء الرئتين، ثم زفير طويل بطيء من الفم.', 'قد يساعد على تحسين المزاج: في تجربة عشوائية صغيرة رفعت خمس دقائق منه يومياً المزاج الإيجابي أكثر من التأمل.'],
    evidence: { level: 'تجربة عشوائية واحدة', text: 'أفضل أذرعها في رفع المزاج الإيجابي وخفض معدّل التنفس، وهي استكشافية بعينات صغيرة' },
    caution: 'الشهيق الثاني بلا إجبار. يُوقَف التمرين عند الدوار أو التنميل.',
  },
  {
    id: 'long-exhale', title: 'الزفير الممتد', inhale: 4, holdIn: 0, exhale: 8, holdOut: 0, perMinute: 5, cycles: 25, icon: 'leaf', holds: false,
    note: 'شهيق 4 · زفير 8 · 5 أنفاس في الدقيقة',
    when: 'لحظة توتر تحتاج إلى تهدئة سريعة.',
    about: ['زفير بضعف مدة الشهيق، بنحو 5 أنفاس في الدقيقة.', 'في تجربة صغيرة ارتبط الزفير الأطول بشعور أكبر بالاسترخاء، والنتائج متفاوتة بين الدراسات.'],
    evidence: { level: 'متوسط إلى ضعيف', text: 'الوتيرة مدعومة، أما نسبة الزفير الأطول فدعمها متضارب' },
  },
  {
    id: 'box', title: 'تمرين الصندوق', inhale: 4, holdIn: 4, exhale: 4, holdOut: 4, perMinute: 3.75, cycles: 19, icon: 'target', holds: true,
    note: 'شهيق 4 · حبس 4 · زفير 4 · حبس 4 · 3.75 نفس في الدقيقة',
    when: 'قبل مهمة تتطلب ثباتاً وتركيزاً، كاجتماع أو اختبار.',
    about: ['أربعة أطوار متساوية: شهيق، حبس، زفير، حبس.', 'قد يساعد على تخفيف التوتر لحظياً؛ أما أثره في نبض القلب فمتفاوت، والأدلة عليه محدودة.'],
    evidence: { level: 'ضعيف إلى متوسط', text: 'أثر لحظي في تجارب صغيرة، ولا أفضلية له على التنفس البطيء بلا حبس' },
  },
  {
    id: 'four-seven-eight', title: 'تنفس \u20664-7-8\u2069', inhale: 4, holdIn: 7, exhale: 8, holdOut: 0, perMinute: 3.2, cycles: 16, icon: 'clock', holds: true,
    note: 'شهيق 4 · حبس 7 · زفير 8 · 3.2 نفس في الدقيقة',
    when: 'مساءً، عند محاولة تهدئة الجسم قبل النوم.',
    about: ['شهيق قصير، ثم حبس سبع ثوانٍ، ثم زفير طويل.', 'الأدلة عليه قليلة: دراسات صغيرة لم يظهر فيها تفوقه على التنفس بست أنفاس في الدقيقة.'],
    evidence: { level: 'ضعيف', text: 'تجارب قليلة وصغيرة ونتائجها متضاربة' },
  },
]
/** The app's one sound choice: a tone when the phase changes, on or off (off by default). */
export const BREATH_SOUND = { label: 'نغمة عند تبدّل المرحلة', default: false }
/** The safety sentence of the three methods without a hold, in full, always under «بدء» (research §3). */
export const BREATH_SAFETY = 'التنفس بلا إجبار وبحجم قريب من المعتاد. يُوقَف التمرين عند الدوار أو التنميل. لا يُمارَس أثناء القيادة. وعند وجود مرض في القلب أو الرئة، أو حمل، أو اضطراب هلع: استشارة الطبيب أولاً.'
/** The safety sentence of the two methods with a hold, in full: on their card and always under «بدء». */
export const BREATH_SAFETY_HOLD = 'يتضمن حبساً للنفَس. يُوقَف التمرين عند الدوار أو التنميل. لا يُمارَس أثناء القيادة أو في الماء. وعند وجود مرض في القلب أو الرئة، أو ارتفاع ضغط غير منضبط، أو حمل، أو اضطراب هلع: استشارة الطبيب أولاً.'
/** What the evidence words measure (research §2): said once under the list. */
export const BREATH_EVIDENCE_NOTE = 'قوة الدليل بحسب البحوث المنشورة، وكلها تقيس غالباً مؤشراً وسيطاً لا نتيجة صحية طويلة المدى.'
export const BREATH_CHECKIN = { question: 'كيف الحال الآن مقارنة بما قبل الجلسة؟', options: ['أهدأ', 'كما كان', 'أكثر توتراً'] }
/** Minutes of breathing on each of the last 7 days, oldest first. */
export const BREATH_WEEK = [5, 5, 0, 10, 5, 3, 5]
/** The two tests of the real app: the exhale length (stops itself at 60 s) and the optional hold
 *  (30 s cap). Personal means, fake numbers. */
export const BREATH_TESTS = {
  exhale: { title: 'اختبار طول الزفير', cap: 60, mean: 14, start: 'بدء الزفير', stop: 'انتهاء الزفير' },
  hold: { title: 'اختبار حبس النفس', cap: 30, mean: 34, start: 'بدء الحبس', stop: 'انتهاء الحبس', note: 'يمكن التوقف في أي لحظة' },
}

/* ---------- المزاج واليوميات ---------- */
export const MOOD_WORDS = ['صعب', '2', '3', '4', 'رائع'] as const
/** Morning mood at each moment (null: not logged yet). */
export const MOOD_TODAY: Record<TimeOfDay, number | null> = { morning: null, day: 3, evening: 3 }
/** The last 7 days, oldest first. Today is the last value. */
export const MOOD_WEEK = [3, 4, 2, 4, 5, 4, 3]
export const MOOD_AVG = 3.6
export const FEELINGS = ['رضا', 'هدوء', 'حماس', 'امتنان', 'تعب', 'تشتّت', 'قلق', 'فخر', 'ملل', 'أمل']
/** 30 days of mood, oldest first, 0 = not logged. */
export const MOOD_30 = [3, 4, 0, 3, 4, 5, 4, 3, 2, 3, 4, 4, 5, 0, 3, 4, 3, 4, 2, 4, 5, 4, 3, 3, 4, 2, 4, 5, 4, 3]

export const MORNING_ENTRY = {
  saved: false,
  priorities: ['إنهاء تمارين الوحدة الثالثة', 'مسودة فقرة المقال الأول', 'محادثة إنجليزية 20 دقيقة'],
  plannedMinutes: 120,
  /** the planned focus minutes of the morning (the real app: 30, 60, 90, 120, 175) */
  minuteOptions: [30, 60, 90, 120, 175],
  gratitude: ['قهوة هادئة قبل العمل', '', ''],
  intention: 'يوم واضح بثلاث أولويات فقط',
}
export const EVENING_ENTRY = {
  achievement: 'أنهيت الوحدة الثانية، ومحادثة إنجليزية 20 دقيقة دون توقف.',
  learned: '',
  tomorrow: '',
  feelings: ['رضا', 'هدوء'],
  /** «دقيقة واحدة»: three sliders that are unset until chosen. */
  oneMinute: { calm: null as number | null, distraction: null as number | null, presence: null as number | null },
  activities: ['عمل', 'قراءة', 'رياضة', 'عائلة', 'تعلّم', 'راحة'],
}
export const DAY_CONTEXT = {
  cycleGoal: 'دورة تأسيس: عادات الصباح والتركيز العميق',
  deepWhy: '(السبب العميق يكتبه صاحب التطبيق بكلماته)',
  rules: ['لا هاتف في أول ساعة', 'أصعب مهمة قبل 12:00', 'إغلاق اليوم قبل 10:30'],
  appointments: [{ time: '4:00', title: 'مكالمة مع المرشد' }],
}
export const ON_THIS_DAY = { when: '15 أكتوبر · قبل شهر', text: 'نص وهمي ليومية سابقة: يوم هادئ، والتركيز أفضل بعد المشي.' }
export const YESTERDAY_DRAFT = 'مسودة وهمية من يومية أمس لم تُحفظ بعد.'
export const DAY_CLOSED_SUMMARY = {
  lines: ['يوم متوازن: 12 من 16 عادة، و95 دقيقة تركيز من 120.', 'المزاج أعلى في الأيام التي بدأت بالمشي.'],
  sources: 4,
  /** (features round, G4) the go-deeper question under the closing summary, and «أسئلة أخرى» */
  question: 'ما الذي يسبق الأيام التي يعلو فيها المزاج؟',
  deeper: ['هل تكرّر هذا في الأسبوع الماضي؟', 'أي العادات الأربع الفائتة أصعب؟', 'ما أقصر خطوة لجلسة تركيز الغد؟'],
}

/* ---------- المراجعة الأسبوعية ---------- */
export const REVIEW_WEEK = {
  range: '9 – 15 نوفمبر',
  generated: false,
  verdict: 'أسبوع على الوتيرة في العادات، ومتأخر في المجال المهني.',
  /** the same verdict when «إظهار المجالات» is off: no domain is named (owner, 2026-11-16) */
  verdictPlain: 'أسبوع على الوتيرة في العادات، ومتأخر في بعض المخرجات.',
  numbers: [
    { label: 'العادات', value: 74, unit: '%', note: '31 من 42 مستحقة', hue: 'hab' as Hue },
    { label: 'التركيز', value: 7.2, unit: 'س', note: 'من 10 ساعات', hue: 'foc' as Hue },
    { label: 'المزاج', value: 3.6, unit: 'من 5', note: 'متوسط 7 أيام', hue: 'moo' as Hue },
    { label: 'التنفّس', value: 33, unit: 'د', note: '6 جلسات', hue: 'bre' as Hue },
  ],
  summary: [
    'أفضل الأيام كانت الخميس والسبت، وكلاهما بدأ بيومية الصباح.',
    'المجال المهني متأخر، وجلسات المحادثة جاءت مرة واحدة من ثلاث.',
    'اقتراح: نقل المحادثة إلى بعد التركيز الصباحي.',
  ],
  reviewDay: 'الأحد',
  reviewed: false,
}
export interface JournalDay {
  iso: string
  day: string
  week: string
  mood: number | null
  feelings: string[]
  morning?: { priorities: string[]; minutes?: number; gratitude?: string }
  evening?: { win?: string; learned?: string; note?: string }
}
/** The journal, newest first: two weeks of entries (the review's log, the day page's «في مثل هذا
 *  اليوم» a week ago). Moods agree with MOOD_30. Today has none yet. Fake text. */
export const JOURNAL_DAYS: JournalDay[] = [
  { iso: '2026-11-14', day: 'السبت 14 نوفمبر', week: 'هذا الأسبوع', mood: 4, feelings: ['رضا', 'هدوء'], morning: { priorities: ['ثلاث أولويات', 'تركيز 90 دقيقة'], minutes: 90 }, evening: { win: 'يوم جيد، والمشي ساعد.', learned: 'الجلسة الأولى أعمق حين تكون قبل الرسائل.' } },
  { iso: '2026-11-13', day: 'الجمعة 13 نوفمبر', week: 'هذا الأسبوع', mood: 5, feelings: ['امتنان', 'هدوء'], morning: { priorities: ['يوم عائلي'] }, evening: { win: 'رحلة قصيرة وقراءة.' } },
  { iso: '2026-11-12', day: 'الخميس 12 نوفمبر', week: 'هذا الأسبوع', mood: 4, feelings: ['حماس'], morning: { priorities: ['الوحدة الثالثة أولاً', 'فقرة المقال'], minutes: 120 }, evening: { win: 'بدأت المقال.', note: 'لم تنتهِ الوحدة.' } },
  { iso: '2026-11-11', day: 'الأربعاء 11 نوفمبر', week: 'هذا الأسبوع', mood: 2, feelings: ['تعب', 'تشتّت'], morning: { priorities: ['نوم متأخر: أولوية واحدة'], minutes: 60 }, evening: { note: 'يوم متقطّع.' } },
  { iso: '2026-11-10', day: 'الثلاثاء 10 نوفمبر', week: 'هذا الأسبوع', mood: 4, feelings: ['رضا'], morning: { priorities: ['مراجعة المفردات', 'تمرين الواجهة'], minutes: 90 } },
  { iso: '2026-11-09', day: 'الاثنين 9 نوفمبر', week: 'هذا الأسبوع', mood: 3, feelings: ['هدوء'], evening: { win: 'خمس جلسات قصيرة.' } },
  { iso: '2026-11-08', day: 'الأحد 8 نوفمبر', week: 'أسبوع 2 نوفمبر', mood: 3, feelings: ['تعب', 'أمل'], evening: { note: 'نص وهمي ليومية سابقة: الوحدة الثانية أصعب من المتوقع، والمشي بعدها ساعد.' } },
  { iso: '2026-11-07', day: 'السبت 7 نوفمبر', week: 'أسبوع 2 نوفمبر', mood: 4, feelings: ['فخر'], morning: { priorities: ['إنهاء الوحدة الثانية'], minutes: 120 }, evening: { win: 'أنهيت الوحدة الثانية.' } },
  { iso: '2026-11-05', day: 'الخميس 5 نوفمبر', week: 'أسبوع 2 نوفمبر', mood: 4, feelings: ['ملل'], morning: { priorities: ['يوم إداري'] }, evening: { note: 'نص وهمي قصير.' } },
]

/* ---------- اسأل ---------- */
export const ASK_SUGGESTED = [
  'ما الذي يعيق المجال العلمي هذا الأسبوع؟',
  'متى يكون تركيزي أعلى؟',
  'اقتراح أولويات الغد',
  'ما العادات الأضعف هذا الشهر؟',
]
/** A ready question that names a domain, as it reads when «إظهار المجالات» is off (review m-2). The answer
 *  is the same one (ASK_ANSWERS holds both keys). Read through `askSuggested(show)` in data/domains.ts. */
export const ASK_SUGGESTED_PLAIN: Record<string, string> = {
  'ما الذي يعيق المجال العلمي هذا الأسبوع؟': 'ما الذي يعيق المخرجات المتأخرة هذا الأسبوع؟',
}
export const ASK_SCOPES = ['آخر 7 أيام', 'آخر 30 يوماً', 'الدورة كلها']
export const ASK_ANSWER = {
  question: 'متى يكون تركيزي أعلى؟',
  lines: ['التركيز أعلى بين 9:00 و11:00 صباحاً، في الأيام التي سبقها مشي الصباح.', 'الجلسات بعد 5:00 مساءً أقصر بنحو الثلث.'],
  days: ['12 نوفمبر', '14 نوفمبر', '9 نوفمبر'],
  sources: [
    { kind: 'جلسة تركيز', title: 'كتابة عميقة · 50 دقيقة', day: '14 نوفمبر' },
    { kind: 'يومية المساء', title: 'المشي ساعد', day: '14 نوفمبر' },
    { kind: 'جلسة تركيز', title: 'مراجعة المفردات · 45 دقيقة', day: '12 نوفمبر' },
  ],
}
export const ASK_CONSENT = {
  provider: 'مزوّد الذكاء الاصطناعي',
  sends: ['نص السؤال', 'ملخص أيام المدى المختار', 'أسماء العادات والأهداف'],
  never: ['اليوميات كاملة', 'أي مفتاح أو كلمة مرور'],
}
export const ASK_MEMORY = [
  { id: 'mem-1', text: 'الأولويات الثلاث في الصباح أولاً', since: '3 نوفمبر' },
  { id: 'mem-2', text: 'الرد بسطرين ثم سؤال واحد', since: '1 نوفمبر' },
]

/* ---------- الإعدادات ---------- */
export const SETTINGS = {
  mission: '(نص وهمي: رسالة شخصية يكتبها صاحب التطبيق بكلماته)',
  vision: '(نص وهمي: رؤية خمس سنوات يكتبها صاحب التطبيق بكلماته)',
  sections: [
    { id: 'profile', group: 'أنا', title: 'رسالتي ورؤيتي' },
    { id: 'targets', group: 'أنا', title: 'الأهداف الرقمية' },
    { id: 'notifications', group: 'التذكيرات', title: 'الإشعارات والتذكيرات' },
    { id: 'reminders', group: 'التذكيرات', title: 'تذكيرات اليوم والمتأخرات' },
    { id: 'ai', group: 'الذكاء', title: 'الذكاء الاصطناعي' },
    { id: 'ai-style', group: 'الذكاء', title: 'أسلوب الرد' },
    { id: 'lenses', group: 'الذكاء', title: 'العدسات' },
    { id: 'memory', group: 'الذكاء', title: 'الذاكرة' },
    { id: 'display', group: 'الجهاز والعرض', title: 'العرض' },
    { id: 'device', group: 'الجهاز والعرض', title: 'هذا الجهاز' },
    { id: 'shortcuts', group: 'الجهاز والعرض', title: 'الاختصارات' },
  ],
  /** the breathing target is weekly in the real app (breath_weekly_target_min) */
  targets: { focusDailyMin: 120, breathWeeklyMin: 35, readingYear: 24 },
  reminders: { morning: '7:30', evening: '9:00', review: 'الأحد 8:00 مساءً' },
  /** consented: false in the mock, so the first AI request (any page) shows the consent once; the store
   *  remembers it for the session (data/store.ts aiConsent). */
  ai: { consented: false, checkin: 'evening' as 'morning' | 'evening', lines: 2 as 1 | 2 },
  device: { name: 'حاسوب المكتب', paired: '31 أكتوبر', version: '0.29.0' },
  shortcuts: [
    { keys: 'G H', label: 'الرئيسية' },
    { keys: 'G D', label: 'اليوم' },
    { keys: 'G A', label: 'العادات' },
    { keys: 'G T', label: 'المهام' },
    { keys: 'G O', label: 'الأهداف' },
    { keys: 'Ctrl+K', label: 'اسأل' },
    { keys: 'N', label: 'تسجيل عادة' },
  ],
}

/* ---------- الاتصال والمزامنة ---------- */
export const SYNC = { pending: 1, lastSync: 'قبل دقيقتين', offlineSince: 'منذ 12:58' }

/* ---------- الإقران ---------- */
export const PAIRING = { codeLength: 8, where: 'الرمز في تطبيق «يومي» على جهاز مقترن: الإعدادات ← هذا الجهاز ← إقران جهاز جديد.' }
