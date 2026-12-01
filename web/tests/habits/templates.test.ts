import { describe, expect, it } from 'vitest';

import { emptyForm, habitType, toHabitIn, validate } from '../../src/habits/form';
import { formFromTemplate, HABIT_TEMPLATES, templateById } from '../../src/habits/templates';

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
