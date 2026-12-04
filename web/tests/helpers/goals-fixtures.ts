// The goals of design section 4.1 as API payloads, for Tuesday 2026-11-10: cycle 1 («التأسيس», from
// 2026-10-31 to 2026-12-26, so day 11 of 57), 122 milestones of which 3 are done, 12 outcomes with the
// titles. Shared by the goals page, the horizons and the timeline tests.

import type { components } from '../../src/api/schema';

type Schemas = components['schemas'];
export type GoalsOut = Schemas['GoalsOut'];
export type GoalOutcome = Schemas['GoalOutcome'];
export type MilestoneFull = Schemas['MilestoneFull'];
export type CardFull = Schemas['CardFull'];
export type CycleOut = Schemas['CycleOut'];

/** The code of the n-th outcome: `G-` and eight lowercase hex digits, the only form a code has. */
export const outcomeCode = (n: number): string => `G-${n.toString(16).padStart(8, '0')}`;

export const TODAY = '2026-11-10';
export const NOON_RIYADH = '2026-11-10T09:00:00Z';

export const OUTCOME_TITLES: Record<string, string> = {
  'G-00000001': 'الصحة الجسدية',
  'G-00000002': 'الصحة النفسية',
  'G-00000003': 'تنظيم الوقت',
  'G-00000004': 'التقدّم الوظيفي',
  'G-00000005': 'مشاريع مقاسة',
  'G-00000006': 'الدراسة والشهادات',
  'G-00000007': 'تعلّم لغة',
  'G-00000008': 'الادّخار',
  'G-00000009': 'مصدر دخل إضافي',
  'G-0000000a': 'المهارات الشخصية',
  'G-0000000b': 'العلاقات',
  'G-0000000c': 'العمل التطوعي',
};

const NO_INDICATOR = { source: 'milestones', value: null, target: null, completion: null, display: 'ring', custom: false } as const;
const NO_AGGREGATE: GoalOutcome['aggregate'] = {
  completion: null,
  weighted: false,
  children_counted: 0,
  children_total: 0,
  measured: 0,
  unmeasured: 0,
  children: [],
};

/** The roll-up of a big goal's small goals, as the server sends it (L-10 Q2/Q3/Q4): empty unless told otherwise. */
export function aggregate(over: Partial<GoalOutcome['aggregate']> = {}): GoalOutcome['aggregate'] {
  return { ...NO_AGGREGATE, children: [], ...over };
}

export function milestone(page_id: string, title: string, over: Partial<MilestoneFull> = {}): MilestoneFull {
  return {
    page_id,
    title,
    outcome_code: 'G-00000001',
    card_page_ids: [],
    cycle_no: 1,
    due_date: null,
    done: false,
    criterion: null,
    evidence: null,
    updated_at: null,
    overdue_days: null,
    ...over,
  };
}

export function outcome(code: string, over: Partial<GoalOutcome> = {}): GoalOutcome {
  return {
    code,
    title: OUTCOME_TITLES[code] ?? code,
    track: 'المسار',
    target_date: '2035-12-31',
    acceptance: `معيار قبول ${code}`,
    status: 'جارٍ',
    milestones_total: 0,
    milestones_done: 0,
    milestones_due: 0,
    completion: null,
    next_milestone: null,
    habits: [],
    indicator: { ...NO_INDICATOR },
    aggregate: { ...NO_AGGREGATE, children: [] },
    kpis: [],
    ...over,
  };
}

export function card(page_id: string, title: string, over: Partial<CardFull> = {}): CardFull {
  return {
    page_id,
    title,
    status: 'قيد التنفيذ',
    outcome_codes: [],
    target_date: null,
    next_step: null,
    updated_at: null,
    habits: [],
    habits_adherence_avg: null,
    milestones_total: 0,
    milestones_done: 0,
    tasks_total: 0,
    tasks_done: 0,
    indicator: { ...NO_INDICATOR },
    ...over,
  };
}

const DAY_MS = 86_400_000;
const isoOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** 21 cycles as the plan has them: the first is 57 days (the story's), the others 84 days; each is
 *  followed by a review week of 7 days, and the next cycle starts the day after it. */
export function cycles(): CycleOut[] {
  const out: CycleOut[] = [];
  let start = Date.UTC(2026, 9, 31);
  for (let n = 1; n <= 21; n += 1) {
    const end = start + (n === 1 ? 56 : 83) * DAY_MS;
    out.push({
      cycle_no: n,
      stage_no: Math.ceil(n / 5),
      start_date: isoOf(start),
      end_date: isoOf(end),
      review_start: isoOf(end + DAY_MS),
      review_end: isoOf(end + 7 * DAY_MS),
      theme: n === 1 ? 'التأسيس' : `موضوع الدورة ${n}`,
      gate: '',
    });
    start = end + 8 * DAY_MS;
  }
  return out;
}

const done = (id: string, title: string, outcome_code: string, due_date: string): MilestoneFull =>
  milestone(id, title, { outcome_code, due_date, done: true });

/** 122 milestones, 3 done. Today is 2026-11-10, a Tuesday (the week runs Sunday 8 to Saturday 14).
 *  Open and near: one two days late, two this week, one in five days, one later this month. The rest
 *  fall from 2027 on. */
export function milestones(): MilestoneFull[] {
  const head: MilestoneFull[] = [
    done('m-done-1', 'تعريف مؤشرات الصحة', 'G-00000001', '2026-11-02'),
    done('m-done-2', 'اختيار مزوّد الدورة', 'G-00000006', '2026-11-04'),
    done('m-done-3', 'جدول المذاكرة الأسبوعي', 'G-00000007', '2026-11-06'),
    milestone('m-late', 'مراجعة الميزانية', { outcome_code: 'G-00000008', due_date: '2026-11-08', overdue_days: 2 }),
    milestone('m-blood', 'فحص الدم السنوي', { outcome_code: 'G-00000001', due_date: '2026-11-12', evidence: 'نتيجة المختبر' }),
    milestone('m-cert', 'تسجيل موعد الاختبار', { outcome_code: 'G-00000006', due_date: '2026-11-13' }),
    milestone('m-five', 'حجز دورة الإنجليزية', { outcome_code: 'G-00000007', due_date: '2026-11-15' }),
    milestone('m-month', 'تحديث السيرة المهنية', { outcome_code: 'G-00000004', due_date: '2026-11-28' }),
  ];
  const rest: MilestoneFull[] = Array.from({ length: 122 - head.length }, (_, i) =>
    milestone(`m-later-${i}`, `محطة لاحقة ${i + 1}`, {
      outcome_code: outcomeCode(1 + (i % 12)),
      due_date: `${2027 + Math.floor(i / 24)}-${String(1 + (i % 12)).padStart(2, '0')}-15`,
      cycle_no: 2 + (i % 19),
    }),
  );
  return [...head, ...rest];
}

export function cards(): CardFull[] {
  return [
    card('c-health', 'خطة اللياقة', {
      outcome_codes: ['G-00000001'],
      target_date: '2026-12-31',
      next_step: 'حجز موعد الفحص',
      milestones_total: 4,
      milestones_done: 1,
    }),
    card('c-english', 'مسار الإنجليزية', { outcome_codes: ['G-00000007'] }),
  ];
}

export function goals(over: Partial<GoalsOut> = {}): GoalsOut {
  const ms = milestones();
  const outcomes = Object.keys(OUTCOME_TITLES).map((code) => {
    const mine = ms.filter((m) => m.outcome_code === code);
    const finished = mine.filter((m) => m.done).length;
    return outcome(code, {
      milestones_total: mine.length,
      milestones_done: finished,
      completion: mine.length === 0 ? null : finished / mine.length,
    });
  });
  return {
    outcomes,
    cycles: cycles(),
    milestones: ms,
    cards: cards(),
    ...over,
  };
}

/** No outcome, no cycle, no milestone and no card: the plan of an owner who has not started. */
export const EMPTY_GOALS: GoalsOut = { outcomes: [], cycles: [], milestones: [], cards: [] };

/** One row of the change log of a goal edit (`GET /v1/goal-changes`). */
export const goalChange = (id: string) => ({
  id,
  target_kind: 'milestone',
  target_id: 'p',
  field: 'title',
  old_value: 'أ',
  new_value: 'ب',
  note: '',
  at: '2026-11-01T00:00:00Z',
  undone_at: null,
  undoable: true,
});
