import { describe, expect, it } from 'vitest';

import { emptyForm, habitType, toHabitIn, validate } from '../../src/habits/form';
import { formFromTemplate, HABIT_TEMPLATES, templateById } from '../../src/habits/templates';
import { problem } from '../copy/words';

const TODAY = '2026-11-10';

describe('the generic habit templates', () => {
  it('offers a short static list with unique ids and unique titles', () => {
    expect(HABIT_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    expect(new Set(HABIT_TEMPLATES.map((t) => t.id)).size).toBe(HABIT_TEMPLATES.length);
    expect(new Set(HABIT_TEMPLATES.map((t) => t.title_ar)).size).toBe(HABIT_TEMPLATES.length);
  });

  it('are in Arabic, with western digits and no address by gender', () => {
    for (const t of HABIT_TEMPLATES) {
      expect(t.title_ar, t.id).toMatch(/[؀-ۿ]/);
      expect(t.title_ar, t.id).not.toMatch(/[٠-٩]/); // no Arabic-Indic digits
      // a noun phrase, never an order or a second person: no «ـك»/«ـي» address, no leading imperative
      expect(t.title_ar, t.id).not.toMatch(/(^|\s)(أنت|أنتِ|اشرب|اشربي|اقرأ|اقرئي|امشِ|امشي|نم|نامي)(\s|$)/);
    }
  });

  it('each fills a form the habit editor accepts as it is', () => {
    for (const t of HABIT_TEMPLATES) {
      const form = formFromTemplate(t.id, TODAY);
      expect(form, t.id).not.toBeNull();
      expect(validate(form!, TODAY), t.id).toEqual({});
      expect(toHabitIn(form!).title_ar).toBe(t.title_ar);
      expect(form!.system).toBe(false);
      expect(form!.goal_ref).toBeNull();
      expect(form!.start_day).toBe(TODAY);
    }
  });

  it('cover a yes or no, a count and a duration', () => {
    const types = new Set(HABIT_TEMPLATES.map((t) => habitType(formFromTemplate(t.id, TODAY)!)));
    expect(types.has('yesno') && types.has('count') && types.has('duration')).toBe(true);
  });

  it('an unknown id is no template, and the empty form is untouched by a template', () => {
    expect(templateById('nope')).toBeUndefined();
    expect(formFromTemplate('nope', TODAY)).toBeNull();
    expect(emptyForm(TODAY).title_ar).toBe('');
  });
});

describe('the template library (W10, the template part of م8)', () => {
  it('has the generic small set: fifteen, the first four keeping their ids', () => {
    expect(HABIT_TEMPLATES).toHaveLength(15);
    expect(HABIT_TEMPLATES.slice(0, 4).map((t) => t.id)).toEqual(['water', 'read', 'walk', 'sleep']);
  });

  it('every title passes the copy scan: no address, no order, no judgement', () => {
    for (const t of HABIT_TEMPLATES) expect(problem(t.title_ar, 'habits/templates.ts'), t.id).toBeNull();
  });

  it('each takes one tap or 1 to 10 minutes: no duration over ten minutes', () => {
    for (const t of HABIT_TEMPLATES) {
      expect(t.minutes, t.id).toBeGreaterThanOrEqual(1);
      expect(t.minutes, t.id).toBeLessThanOrEqual(10);
      if (t.kind === 'duration') {
        expect(t.unit, t.id).toBe('min');
        expect(t.target_per_period, t.id).toBeLessThanOrEqual(10);
      }
    }
  });

  it('holds no personal content and no plan code', () => {
    for (const t of HABIT_TEMPLATES) {
      expect(t.title_ar, t.id).not.toMatch(/O\d{1,2}|G-[0-9a-f]{8}/);
      expect(JSON.stringify(t), t.id).not.toMatch(/goal|outcome|ac_ref/);
    }
  });

  it('offers a weekly yes/no habit (N times a week) beside the daily ones', () => {
    const weekly = HABIT_TEMPLATES.filter((t) => t.period === 'week');
    expect(weekly.length).toBeGreaterThanOrEqual(2);
    const form = formFromTemplate('workout', TODAY)!;
    expect(form.period).toBe('week');
    expect(form.target_per_period).toBe(3);
    expect(form.kind).toBe('boolean');
  });

  it('formFromTemplate fills the fields and leaves the reminders empty (nothing rings by itself)', () => {
    for (const t of HABIT_TEMPLATES) {
      const form = formFromTemplate(t.id, TODAY)!;
      expect(form.reminders, t.id).toEqual([]);
      expect(form.title_ar).toBe(t.title_ar);
      expect(form.kind).toBe(t.kind);
      expect(form.period).toBe(t.period);
      expect(form.target_per_period).toBe(t.target_per_period);
      expect(form.anchor).toBe(t.anchor);
    }
  });
});

