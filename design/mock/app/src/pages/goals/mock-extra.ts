/* بيانات إضافية لمجموعة «الأهداف» وحدها، بشكل mock.ts ومشتقة منه. وهمية ومحايدة: لا أسماء ولا رموز
   حقيقية من الخطة، ولا أوقات صلاة. يطويها المتحكم في mock.ts عند الدمج (انظر التقرير).
   - محطات إضافية لكل مخرج (للخط الزمني، والأقرب استحقاقاً، وجدول المحطات)؛
   - مهام لهدفين آخرين؛
   - دورات الخطة (84 يوماً، من 31 أكتوبر 2026 إلى 31 ديسمبر 2031)؛
   - سجل تعديل «متعارض» و«طُبّق» ليظهر في السجل حالاته؛
   - عناوين حالات الهدف، وأعمدة الجداول الثلاثة. */
import type { Task } from '@/data/mock'

export const PLAN = { start: '2026-10-31', end: '2031-12-31', cycleDays: 84 }

export interface ExtraMilestone {
  id: string
  goal: string
  title: string
  dueIso: string
  done: boolean
  criterion?: string
  evidence?: string
}

/** Milestones not in mock.ts, by goal ref. The ones in mock.ts stay where they are (goal.milestones). */
export const EXTRA_MILESTONES: ExtraMilestone[] = [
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

/** Tasks of goals that have none in mock.ts. */
export const EXTRA_TASKS: Record<string, Task[]> = {
  'g-o6-1': [
    { id: 't-o6-1', title: 'كتابة نص الصفحة الأولى', done: true },
    { id: 't-o6-2', title: 'اختيار صورة الغلاف', done: false, dueLabel: 'غداً' },
  ],
  'g-o3-1': [
    { id: 't-o3-1', title: 'حل تمارين الوحدة الرابعة', done: false, dueLabel: '20 نوفمبر' },
  ],
}

/** The words of a goal's own status field (an editable choice, as in the plan). */
export const GOAL_STATUS_WORDS = ['جارٍ', 'منجز جزئياً', 'منجز', 'متوقف'] as const

/** Edits already settled, to show the six states of the log (the pending ones are PENDING_EDITS). */
export const SETTLED_EDITS = [
  { goal: 'g-o4-1', target: 'm-o4-u2', field: 'الدليل', before: '—', after: 'شهادة إتمام الوحدة', at: '6 نوفمبر', status: 'applied' as const },
  { goal: 'g-o4-1', target: 'm-o4-u4', field: 'الموعد', before: '19 نوفمبر', after: '26 نوفمبر', at: '10 نوفمبر', status: 'conflict' as const },
]

/* ---------- the three tables and their columns (the column chooser) ---------- */
export type TableId = 'outcomes' | 'milestones' | 'goals'
export const TABLE_LABELS: Record<TableId, string> = { outcomes: 'المخرجات', milestones: 'المحطات', goals: 'الأهداف' }
export const TABLE_COLUMNS: Record<TableId, { key: string; label: string }[]> = {
  outcomes: [
    { key: 'title', label: 'المخرج' },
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
    { key: 'outcome', label: 'المخرج' },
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
    { key: 'outcome', label: 'المخرج' },
    { key: 'measure', label: 'القياس' },
    { key: 'status', label: 'الحالة' },
    { key: 'milestones', label: 'المحطات المنجزة' },
    { key: 'tasks', label: 'المهام المنجزة' },
    { key: 'habits', label: 'العادات' },
    { key: 'deadline', label: 'الموعد' },
    { key: 'pending', label: 'التعديلات المعلّقة' },
  ],
}
export const DEFAULT_COLUMNS: Record<TableId, string[]> = {
  outcomes: ['title', 'pace', 'status', 'next', 'deadline'],
  milestones: ['title', 'outcome', 'due', 'done', 'cycle'],
  goals: ['title', 'outcome', 'measure', 'status', 'milestones', 'deadline'],
}
