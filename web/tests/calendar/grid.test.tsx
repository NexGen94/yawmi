// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it, vi } from 'vitest';

import { setCalendar } from '../../src/lib/calendar';
import { fmt } from '../../src/lib/format';
import CalendarPage from '../../src/pages/calendar';
import { applyDigits } from '../../src/settings/digits';
import { habit, item, TODAY, useCalendarHarness } from '../helpers/calendar-fixtures';

// The month and the week grid: roles, numbers, week start, the neutral words of a day with no log, and
// the keys. Every test runs on Tuesday 2026-11-10 in Riyadh, Sunday first, in a 1440-wide window.

const server = useCalendarHarness();

async function open(search: string): Promise<ReturnType<typeof render>> {
  history.replaceState(null, '', `/calendar${search}`);
  const view = render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
  return view;
}

async function grid(search: string): Promise<HTMLElement> {
  await open(search);
  return screen.findByRole('table');
}

const cellOf = (day: string): HTMLElement => {
  const found = screen.getAllByRole('cell').find((c) => c.getAttribute('data-day') === day);
  if (!found) throw new Error(`no cell for ${day}`);
  return found;
};

/** The day the address names; no `day` is today (the address leaves it out). */
/** What a screen reader says for a cell: its content, the visually hidden name. */
/** The button of a day (V3-06 review round 2): what Tab reaches and Enter or Space presses. */
const dayOf = (day: string): HTMLButtonElement => cellOf(day).querySelector('button.cal-day') as HTMLButtonElement;
const nameOf = (cell: HTMLElement): string => cell.querySelector('.cal-name')?.textContent ?? '';

const dayParam = (): string => new URLSearchParams(location.search).get('day') ?? TODAY;

describe('the month grid', () => {
  it('month_cell_shows_gregorian_period_and_western_digits', async () => {
    await grid('?view=month&day=2026-11-10');
    const header = screen.getByRole('group', { name: 'التنقل في التقويم' });
    // the Gregorian period alone (D-159): no Hijri range beside it
    expect(header.querySelector('.cal-period')?.textContent).toBe('نوفمبر 2026');
    const cells = screen.getAllByRole('cell');
    expect(cells).toHaveLength(35);
    for (const cell of cells) {
      expect(cell.querySelector('.cal-d')?.textContent, cell.getAttribute('data-day') ?? '').toMatch(/^[0-9]+$/);
      expect(cell.querySelector('.cal-num')?.textContent, cell.getAttribute('data-day') ?? '').toMatch(/^[0-9]+$/);
    }
  });

  it('digits_arab_setting_changes_cell_numbers', async () => {
    await grid('?view=month&day=2026-11-10');
    expect(cellOf('2026-11-05').querySelector('.cal-num')?.textContent).toBe('5');
    await act(async () => {
      applyDigits('arab');
    });
    await waitFor(() => expect(cellOf('2026-11-05').querySelector('.cal-num')?.textContent).toBe('٥'));
  });

  // V3-06 review round 2 (6): a `grid` promises arrow keys, which the calendar has not had since D-171. It
  // is a table now: every day is a button (a Tab stop of its own, pressed with Enter or Space), selected
  // by `aria-pressed`, today by `aria-current` (it was a grid of focusable gridcells with aria-selected)
  it('table_roles_and_every_day_a_button', async () => {
    await grid('?view=month&day=2026-11-10');
    expect(screen.queryByRole('grid')).toBeNull();
    expect(screen.getAllByRole('table')).toHaveLength(1);
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(6); // the weekday row and five weeks
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    // V3-11 (axe «empty-table-header»): each column header holds its day's whole name as text, hidden from the
    // eye, beside the short name drawn (aria-hidden); a name only in aria-label left the header with no text
    for (const head of within(table).getAllByRole('columnheader')) {
      expect(head.hasAttribute('aria-label')).toBe(false);
      expect(head.querySelector('.visually-hidden')?.textContent).toMatch(/^ال(أحد|اثنين|ثلاثاء|أربعاء|خميس|جمعة|سبت)$/);
    }
    const cells = within(table).getAllByRole('cell');
    expect(cells).toHaveLength(35);
    expect(cells.filter((c) => c.hasAttribute('tabindex'))).toHaveLength(0);
    const days = cells.map((c) => c.querySelector('button.cal-day') as HTMLButtonElement);
    expect(days.every((b) => b !== null && b.type === 'button' && b.tabIndex === 0)).toBe(true);
    expect(days.filter((b) => b.getAttribute('aria-current') === 'date').map((b) => b.getAttribute('data-day'))).toEqual([TODAY]);
    expect(days.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('data-day'))).toEqual(['2026-11-10']);
    expect(table.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(table.getAttribute('aria-labelledby') ?? '')?.textContent).toContain('نوفمبر 2026');
  });

  it('a cell is named by its weekday and date, today, and how many items it holds', async () => {
    server.items = [habit('2026-11-10', 'done'), item({ kind: 'task', day: '2026-11-10', title: 'تقرير' }), item({ kind: 'task', day: '2026-11-11', title: 'فاتورة' })];
    await grid('?view=month&day=2026-11-10');
    await waitFor(() => expect(nameOf(cellOf('2026-11-10'))).toContain('بندان'));
    const today = nameOf(cellOf('2026-11-10'));
    expect(today).toBe(`${fmt.day('2026-11-10')}، اليوم، بندان`);
    // and that is the accessible name of the day's button (content, not a label)
    expect(screen.getByRole('button', { name: new RegExp(`^${fmt.day('2026-11-10')}`) })).toBe(dayOf('2026-11-10'));
    expect(nameOf(cellOf('2026-11-11'))).toContain('بند واحد');
    expect(nameOf(cellOf('2026-11-12'))).toContain('لا شيء');
    expect(nameOf(cellOf('2026-11-12'))).not.toContain('اليوم');
  });

  it('a day outside the month is marked by shape as well as by colour', async () => {
    await grid('?view=month&day=2026-11-10');
    const out = cellOf('2026-12-02');
    expect(out.classList.contains('out')).toBe(true);
    expect(out.getAttribute('data-out')).toBe('true');
    expect(cellOf('2026-11-12').getAttribute('data-out')).toBeNull();
  });
});

describe('the week grid', () => {
  it('week_starts_on_user_week_start', async () => {
    for (const [weekStart, first, from] of [
      ['mon', 'الاثنين', '2026-11-09'],
      ['sun', 'الأحد', '2026-11-08'],
      ['sat', 'السبت', '2026-11-07'],
    ] as const) {
      server.requests.length = 0;
      setCalendar({ weekStart });
      const view = await open('?view=week&day=2026-11-10');
      const heads = await screen.findAllByRole('columnheader');
      expect(heads[0]?.querySelector('.visually-hidden')?.textContent, weekStart).toBe(first);
      expect(screen.getAllByRole('cell').map((c) => c.getAttribute('data-day'))[0], weekStart).toBe(from);
      await waitFor(() => expect(server.requests[0]?.from, weekStart).toBe(from));
      view.unmount();
    }
  });

  it('none_status_is_neutral', async () => {
    server.items = [habit('2026-11-05', 'none', 'كوب ماء'), habit('2026-11-12', 'none', 'كوب ماء'), habit('2026-11-06', 'missed', 'قراءة', 'read')];
    await grid('?view=month&day=2026-11-05');
    const past = await screen.findByRole('region', { name: /^العادات/ });
    expect(within(past).getByText('لم تُسجَّل')).toBeTruthy();
    expect(within(past).queryByText('مجدولة')).toBeNull();
    // the neutral mark and no signal tone anywhere on the page
    expect(document.querySelector('[class*="signal"]')).toBeNull();
    fireEvent.click(dayOf('2026-11-12'));
    const future = await screen.findByRole('region', { name: /^العادات/ });
    await waitFor(() => expect(within(future).getByText('مجدولة')).toBeTruthy());
    expect(within(future).queryByText('لم تُسجَّل')).toBeNull();
    // a stored `missed` is a day not logged, never a new word
    fireEvent.click(dayOf('2026-11-06'));
    await waitFor(() => expect(within(screen.getByRole('region', { name: /^العادات/ })).getByText('لم تُسجَّل')).toBeTruthy());
    expect(document.body.textContent).not.toMatch(/فائتة|فاتت|missed/);
  });
});

// What a screen reader is told when a key moves the focus: the cell names itself, the one sentence under the
// grid says the day, and the period is not read out a third time (W12 fix round 1).
describe('what a screen reader hears', () => {
  it.each(['week', 'month'])('%s view: the sentence under the grid is the one live region, the period is a plain heading', async (view) => {
    const table = await grid(`?view=${view}&day=2026-11-10`);
    const live = [...document.querySelectorAll('[aria-live]')];
    expect(live.map((el) => el.className)).toEqual(['cal-sel']);
    const heading = document.getElementById(table.getAttribute('aria-labelledby') ?? '');
    expect(heading?.tagName).toBe('H2');
    expect(heading?.getAttribute('aria-live')).toBeNull();
    expect(heading?.textContent).toContain('نوفمبر 2026');
    // the grid is named by that heading (the Gregorian period)
    const main = heading?.querySelector('.cal-period-main')?.textContent ?? '';
    expect(screen.getByRole('table', { name: (name) => name.startsWith(main) })).toBe(table);
  });
});

describe("today is the person's own day, not Riyadh's", () => {
  // Every other test of the page runs in Asia/Riyadh, where the person's day and the server's agree. Here the
  // zone of the prefs puts the same instant on another date, so code that kept `todayRiyadh` or the default
  // zone would mark the wrong cell (W12 fix round 1).
  it.each([
    ['Pacific/Kiritimati', '2026-11-10T23:30:00+03:00', '2026-11-11'],
    ['America/Los_Angeles', '2026-11-10T09:00:00+03:00', '2026-11-09'],
  ])('%s: at %s the marked, selected and requested day is %s', async (timeZone, now, expected) => {
    vi.setSystemTime(new Date(now));
    setCalendar({ timeZone });
    await grid('?view=month');
    expect(
      screen
        .getAllByRole('cell')
        .filter((c) => c.querySelector('button.cal-day')?.getAttribute('aria-current') === 'date')
        .map((c) => c.getAttribute('data-day')),
    ).toEqual([expected]);
    expect(dayOf(expected).getAttribute('aria-pressed')).toBe('true');
    // the span asked for holds that day, and the live sentence is about it
    const asked = server.requests[0];
    expect(asked && asked.from <= expected && expected <= asked.to).toBe(true);
    expect(document.querySelector('.cal-sel')?.textContent).toContain(fmt.day(expected));
  });
});

describe('the keys of the calendar (D-171: Tab, Enter, Space, Esc only)', () => {
  it('every day is a button in the Tab order, and the arrows, Home, End and the page keys move nothing', async () => {
    await grid('?view=month&day=2026-11-10');
    dayOf('2026-11-10').focus();
    for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']) {
      expect(fireEvent.keyDown(dayOf('2026-11-10'), { key }), key).toBe(true);
    }
    expect(dayParam()).toBe('2026-11-10');
    expect(document.activeElement).toBe(dayOf('2026-11-10'));
  });

  it('pressing a day selects it and leaves the focus on it; there is no Escape binding', async () => {
    await grid('?view=month&day=2026-11-10');
    dayOf('2026-11-13').focus();
    // Enter and Space on a button are its click
    fireEvent.click(dayOf('2026-11-13'));
    await waitFor(() => expect(dayParam()).toBe('2026-11-13'));
    expect(screen.getByRole('heading', { level: 2, name: new RegExp(fmt.day('2026-11-13')) })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(dayOf('2026-11-13')));
    expect(dayOf('2026-11-13').getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(dayOf('2026-11-13'), { key: 'Escape' });
    expect(dayParam()).toBe('2026-11-13');
  });
});
