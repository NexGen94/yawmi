// Generic habit templates for a new account (W1, D-102). A fresh account starts with no habit; the
// empty habits screen offers these as a starting point. A template is only a way to open the editor
// already filled: it is never saved by itself, the person reads it, changes it and saves it (or does
// not). Static, Arabic, noun phrases (no address by gender), western digits.

import { emptyForm, type HabitForm } from './form';
import type { HabitAnchor, HabitKind, HabitPeriod, HabitUnit } from './types';

export interface HabitTemplate {
  id: string;
  title_ar: string;
  kind: HabitKind;
  unit: HabitUnit;
  period: HabitPeriod;
  target_per_period: number;
  anchor: HabitAnchor;
  /** What one go takes, in whole minutes (1 is a single tap). A template asks for ten minutes at most. */
  minutes: number;
}

/** The library: small generic habits, each one tap or 1 to 10 minutes. No personal content and no plan codes.
 *  The ids of the first four were the whole list before the library grew; they keep their names. */
export const HABIT_TEMPLATES: readonly HabitTemplate[] = [
  { id: 'water', title_ar: 'شرب الماء', kind: 'count', unit: '', period: 'day', target_per_period: 8, anchor: 'free', minutes: 1 },
  { id: 'read', title_ar: 'قراءة 10 صفحات', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'free', minutes: 10 },
  { id: 'walk', title_ar: 'المشي', kind: 'duration', unit: 'min', period: 'day', target_per_period: 10, anchor: 'free', minutes: 10 },
  { id: 'sleep', title_ar: 'النوم قبل الساعة 11', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'before_sleep', minutes: 1 },
  { id: 'bed', title_ar: 'ترتيب الفراش', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'after_wake', minutes: 2 },
  { id: 'plan', title_ar: 'مراجعة خطة اليوم', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'after_wake', minutes: 5 },
  { id: 'stretch', title_ar: 'تمارين التمدد', kind: 'duration', unit: 'min', period: 'day', target_per_period: 5, anchor: 'after_wake', minutes: 5 },
  { id: 'breathe', title_ar: 'التنفّس الهادئ', kind: 'duration', unit: 'min', period: 'day', target_per_period: 3, anchor: 'free', minutes: 3 },
  { id: 'journal', title_ar: 'تدوين ثلاثة أمور جيدة', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'before_sleep', minutes: 5 },
  { id: 'tidy', title_ar: 'ترتيب عشر دقائق', kind: 'duration', unit: 'min', period: 'day', target_per_period: 10, anchor: 'free', minutes: 10 },
  { id: 'screens', title_ar: 'إطفاء الشاشات قبل النوم', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'before_sleep', minutes: 1 },
  { id: 'learn', title_ar: 'تعلّم جديد لعشر دقائق', kind: 'duration', unit: 'min', period: 'day', target_per_period: 10, anchor: 'free', minutes: 10 },
  { id: 'move', title_ar: 'وقفة حركة بعد الجلوس الطويل', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'free', minutes: 2 },
  { id: 'workout', title_ar: 'تمرين رياضي خفيف', kind: 'boolean', unit: '', period: 'week', target_per_period: 3, anchor: 'free', minutes: 10 },
  { id: 'reach', title_ar: 'التواصل مع صديق أو قريب', kind: 'boolean', unit: '', period: 'week', target_per_period: 2, anchor: 'free', minutes: 5 },
];

export function templateById(id: string): HabitTemplate | undefined {
  return HABIT_TEMPLATES.find((t) => t.id === id);
}

/** The editor's form for template `id`, starting `today`; `null` for an id that is no template. */
export function formFromTemplate(id: string, today: string): HabitForm | null {
  const t = templateById(id);
  if (t === undefined) return null;
  return {
    ...emptyForm(today),
    title_ar: t.title_ar,
    kind: t.kind,
    unit: t.unit,
    period: t.period,
    target_per_period: t.target_per_period,
    anchor: t.anchor,
  };
}
