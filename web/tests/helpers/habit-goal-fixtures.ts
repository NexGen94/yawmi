// The goal a habit is drafted from in the habit tests: «إتقان الإنجليزية» (G-00000007), whose next milestone is
// ms-7, and the draft `POST /v1/goals/ms-7/to-habit` answers with.
import type { components } from '../../src/api/schema';
import { DAY } from './today-fixtures';

type Draft = components['schemas']['HabitDraft'];
type OverviewOutcome = components['schemas']['OverviewOut']['outcomes'][number];

/** The big goal G-00000007 as the overview lists it. */
export const ENGLISH_GOAL: OverviewOutcome = {
  code: 'G-00000007',
  title: 'إتقان الإنجليزية',
  track: 'مهني',
  target_date: '2027-12-31',
  status: 'جارٍ',
  milestones_total: 4,
  milestones_done: 1,
  completion: 0.25,
  habits: [],
  next_milestone: { page_id: 'ms-7', title: 'اختبار المستوى', due_date: '2026-12-20', cycle_no: 2 },
};

/** The draft for milestone ms-7: two hours a week, from today. */
export const habitDraft = (over: Partial<Draft> = {}): Draft => ({
  title_ar: 'اختبار المستوى',
  goal_ref: 'ms-7',
  outcome: 'G-00000007',
  ac_ref: null,
  kind: 'duration',
  unit: 'min',
  target_per_period: 120,
  period: 'week',
  schedule_kind: 'every_day',
  weekday_mask: null,
  every_n: null,
  anchor_day: null,
  anchor: 'free',
  start_day: DAY,
  end_day: null,
  polarity: 'build',
  identity_text: null,
  reminders: [],
  ...over,
});
