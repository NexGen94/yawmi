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
}

export const HABIT_TEMPLATES: readonly HabitTemplate[] = [
  { id: 'water', title_ar: 'شرب الماء', kind: 'count', unit: '', period: 'day', target_per_period: 8, anchor: 'free' },
  { id: 'read', title_ar: 'قراءة 10 صفحات', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'free' },
  { id: 'walk', title_ar: 'المشي', kind: 'duration', unit: 'min', period: 'day', target_per_period: 30, anchor: 'free' },
  { id: 'sleep', title_ar: 'النوم قبل الساعة 11', kind: 'boolean', unit: '', period: 'day', target_per_period: 1, anchor: 'before_sleep' },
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
