// @vitest-environment happy-dom
// W15, S6: the empty start of a brand-new account. One reusable component says in a sentence what the
// page is for, offers «بداية صغيرة» and «عادة جديدة», and lists the generic templates. It creates
// nothing by itself: every link only opens the editor.
import { render, screen, within } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';

import { EmptyStart, START_SMALL } from '../../src/habits/EmptyStart';
import { HABIT_TEMPLATES, templateById } from '../../src/habits/templates';

describe('the empty start', () => {
  it('says what the page is for, in the caller words', () => {
    render(<EmptyStart purpose="العادات أفعال صغيرة تتكرر." />);
    expect(screen.getByText('العادات أفعال صغيرة تتكرر.')).toBeTruthy();
  });

  it('offers one primary action, «عادة جديدة», and «بداية صغيرة» beside it', () => {
    render(<EmptyStart purpose="x" />);
    const create = screen.getByRole('link', { name: 'عادة جديدة' });
    expect(create.getAttribute('href')).toBe('/habits/new');
    expect(create.className).toContain('btn-primary');
    const small = screen.getByRole('link', { name: 'بداية صغيرة' });
    // V3-08: «بداية صغيرة» opens the three-step «العادة الأولى», which starts on START_SMALL
    expect(small.getAttribute('href')).toBe('/habits/first');
    expect(small.className).not.toContain('btn-primary');
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('a page that has «عادة جديدة» already turns it off, and «بداية صغيرة» is then the main action', () => {
    render(<EmptyStart purpose="x" create={false} />);
    expect(screen.queryByRole('link', { name: 'عادة جديدة' })).toBeNull();
    expect(screen.getByRole('link', { name: 'بداية صغيرة' }).className).toContain('btn-primary');
  });

  it('starts small with a template that is one tap a day', () => {
    const template = templateById(START_SMALL);
    expect(template).toBeDefined();
    expect(template?.kind).toBe('boolean');
    expect(template?.period).toBe('day');
    expect(template?.minutes).toBeLessThanOrEqual(1);
  });

  it('lists every generic template as a link to the editor, or only the first few when asked', () => {
    const { unmount } = render(<EmptyStart purpose="x" />);
    const all = within(screen.getByRole('list', { name: 'قوالب عادات' })).getAllByRole('link');
    expect(all.map((l) => l.getAttribute('href'))).toEqual(HABIT_TEMPLATES.map((t) => `/habits/new?template=${t.id}`));
    unmount();
    render(<EmptyStart purpose="x" templates={4} />);
    expect(within(screen.getByRole('list', { name: 'قوالب عادات' })).getAllByRole('link')).toHaveLength(4);
    expect(screen.getByRole('link', { name: 'كل القوالب' }).getAttribute('href')).toBe('/habits?library=1');
  });

  it('carries no personal or seeded content and no English', () => {
    render(<EmptyStart purpose="x" />);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/[A-Za-z]{3,}/);
    expect(text).not.toMatch(/G-[0-9a-f]{8}|O\d{1,2}\b/);
  });
});
