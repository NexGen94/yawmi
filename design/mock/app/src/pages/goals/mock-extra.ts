/* بيانات إضافية لمجموعة «الأهداف» وحدها، بشكل mock.ts ومشتقة منه. وهمية ومحايدة: لا أسماء ولا رموز
   حقيقية من الخطة، ولا أوقات صلاة. يطويها المتحكم في mock.ts عند الدمج (انظر التقرير).
   - (المحطات الإضافية والمهام انتقلت إلى mock.ts في جولة المزايا)؛
   - دورات الخطة (84 يوماً، من 31 أكتوبر 2026 إلى آخر موعد في بياناتك)؛
   - سجل تعديل «متعارض» و«طُبّق» ليظهر في السجل حالاته؛
   - عناوين حالات الهدف، وأعمدة الجداول الثلاثة. */
import { MORE_MILESTONES, OUTCOMES, TODAY, type Hue, type IconName, type MoreMilestone } from '@/data/mock'

/** The span is derived from the data (W1: no fixed plan range): it ends on the latest deadline of any big goal. */
export const PLAN = { start: TODAY.cycle.startIso, end: OUTCOMES.reduce((m, o) => (o.deadline > m ? o.deadline : m), TODAY.iso), cycleDays: 84 }

/** The milestones not on a goal in mock.ts: moved to mock.ts MORE_MILESTONES (features round), one list
 *  for every page; this name stays for the group's code. */
export type ExtraMilestone = MoreMilestone
export const EXTRA_MILESTONES: ExtraMilestone[] = MORE_MILESTONES

/* (features round) The tasks of g-o6-1 and g-o3-1 that lived here moved to mock.ts TASKS, read from
   data/tasks.ts with every other task. */

/** The words of a goal's own status field (an editable choice, as in the plan). */
export const GOAL_STATUS_WORDS = ['جارٍ', 'منجز جزئياً', 'منجز', 'متوقف'] as const

/** Edits already settled, to show the six states of the log (the pending ones are PENDING_EDITS). */
export const SETTLED_EDITS = [
  { goal: 'g-o4-1', target: 'm-o4-u2', field: 'الدليل', before: '—', after: 'شهادة إتمام الوحدة', at: '6 نوفمبر', status: 'applied' as const },
  { goal: 'g-o4-1', target: 'm-o4-u4', field: 'الموعد', before: '19 نوفمبر', after: '26 نوفمبر', at: '10 نوفمبر', status: 'conflict' as const },
]

/* ---------- the three tables and their columns (the column chooser) ---------- */
export type TableId = 'outcomes' | 'milestones' | 'goals'
export const TABLE_LABELS: Record<TableId, string> = { outcomes: 'الأهداف الكبيرة', milestones: 'المحطات', goals: 'الأهداف' }
export const TABLE_COLUMNS: Record<TableId, { key: string; label: string }[]> = {
  outcomes: [
    { key: 'title', label: 'الهدف الكبير' },
    { key: 'domain', label: 'المجال' },
    { key: 'pace', label: 'الوتيرة' },
    { key: 'status', label: 'الحالة' },
    { key: 'goals', label: 'الأهداف' },
    { key: 'milestones', label: 'المحطات المنجزة' },
    { key: 'next', label: 'المحطة التالية' },
    { key: 'habits', label: 'العادات' },
    { key: 'deadline', label: 'الموعد' },
  ],
  milestones: [
    { key: 'title', label: 'المحطة' },
    { key: 'outcome', label: 'الهدف الكبير' },
    { key: 'goal', label: 'الهدف' },
    { key: 'due', label: 'الموعد' },
    { key: 'done', label: 'الإنجاز' },
    { key: 'late', label: 'التأخر' },
    { key: 'cycle', label: 'الدورة' },
    { key: 'evidence', label: 'الدليل' },
    { key: 'pending', label: 'التعديلات المعلّقة' },
  ],
  goals: [
    { key: 'title', label: 'الهدف' },
    { key: 'outcome', label: 'الهدف الكبير' },
    { key: 'measure', label: 'القياس' },
    { key: 'status', label: 'الحالة' },
    { key: 'milestones', label: 'المحطات المنجزة' },
    { key: 'tasks', label: 'المهام المنجزة' },
    { key: 'habits', label: 'العادات' },
    // features round, G2: the nearest open milestone or task
    { key: 'next', label: 'الخطوة التالية' },
    { key: 'deadline', label: 'الموعد' },
    { key: 'pending', label: 'التعديلات المعلّقة' },
  ],
}
export const DEFAULT_COLUMNS: Record<TableId, string[]> = {
  outcomes: ['title', 'pace', 'status', 'next', 'deadline'],
  milestones: ['title', 'outcome', 'due', 'done', 'cycle'],
  goals: ['title', 'outcome', 'measure', 'status', 'next', 'milestones', 'deadline'],
}

/* ---------- لوحة الرؤية (W23): بلاطات بكلمات صاحب الخطة نفسه، وهمية ومحايدة ---------- */
/** One tile of the vision board: the person's own words (first person, no gendered form), the big goal
 *  it serves, and the horizon it looks at. Mock text only. */
export interface VisionTile { id: string; words: string; icon: IconName; hue: Hue; outcome: string; when: string }
export const VISION_TILES: VisionTile[] = [
  { id: 'v-body', words: 'صباحات خفيفة، وحركة كل يوم دون عناء.', icon: 'heart', hue: 'hab', outcome: 'O1', when: 'خمس سنوات' },
  { id: 'v-lang', words: 'أتحدّث اللغة الثانية بثقة في أي مجلس.', icon: 'lang', hue: 'foc', outcome: 'O3', when: 'سنتان' },
  { id: 'v-work', words: 'شهادة مهنية تفتح لي باب العمل الذي أريده.', icon: 'target', hue: 'moo', outcome: 'O4', when: 'سنة' },
  { id: 'v-home', words: 'أسبوع فيه وقت ثابت مع العائلة، بلا استعجال.', icon: 'leaf', hue: 'bre', outcome: 'O9', when: 'كل أسبوع' },
  { id: 'v-make', words: 'مشروع صغير منشور، ينفع من يقرؤه.', icon: 'pen', hue: 'foc', outcome: 'O6', when: 'سنة' },
  { id: 'v-calm', words: 'هدوء أعود إليه بالتنفّس مهما ازدحم اليوم.', icon: 'wind', hue: 'bre', outcome: 'O11', when: 'كل يوم' },
]
