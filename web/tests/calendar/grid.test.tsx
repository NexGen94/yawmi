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
  return screen.findByRole('grid');
}

const cellOf = (day: string): HTMLElement => {
  const found = screen.getAllByRole('gridcell').find((c) => c.getAttribute('data-day') === day);
  if (!found) throw new Error(`no cell for ${day}`);
  return found;
};

/** The day the address names; no `day` is today (the address leaves it out). */
/** What a screen reader says for a cell: its content, the visually hidden name. */
const nameOf = (cell: HTMLElement): string => cell.querySelector('.cal-name')?.textContent ?? '';

const dayParam = (): string => new URLSearchParams(location.search).get('day') ?? TODAY;

describe('the month grid', () => {
  it('month_cell_shows_hijri_range_and_western_digits', async () => {
    await grid('?view=month&day=2026-11-10');
    const header = screen.getByRole('group', { name: 'التنقل في التقويم' });
    expect(header.textContent).toContain('جمادى الأولى – جمادى الآخرة 1448');
    const cells = screen.getAllByRole('gridcell');
    expect(cells).toHaveLength(35);
    for (const cell of cells) {
      expect(cell.querySelector('.cal-num')?.textContent, cell.getAttribute('data-day') ?? '').toMatch(/^[0-9]+$/);
      expect(cell.querySelector('.cal-hj')?.textContent, cell.getAttribute('data-day') ?? '').toMatch(/^[0-9]+$/);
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

  it('grid_roles_and_single_tab_stop', async () => {
    await grid('?view=month&day=2026-11-10');
    expect(screen.getAllByRole('grid')).toHaveLength(1);
    const table = screen.getByRole('grid');
    expect(within(table).getAllByRole('row')).toHaveLength(6); // the weekday row and five weeks
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    const cells = within(table).getAllByRole('gridcell');
    expect(cells).toHaveLength(35);
    expect(cells.filter((c) => c.getAttribute('tabindex') === '0')).toHaveLength(1);
    expect(cells.filter((c) => c.getAttribute('tabindex') === '-1')).toHaveLength(34);
    expect(cells.filter((c) => c.getAttribute('aria-current') === 'date').map((c) => c.getAttribute('data-day'))).toEqual([TODAY]);
    expect(cells.filter((c) => c.getAttribute('aria-selected') === 'true').map((c) => c.getAttribute('data-day'))).toEqual(['2026-11-10']);
    expect(table.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(table.getAttribute('aria-labelledby') ?? '')?.textContent).toContain('نوفمبر 2026');
  });

  it('a cell is named by its weekday and date, its Hijri date, today, and how many items it holds', async () => {
    server.items = [habit('2026-11-10', 'done'), item({ kind: 'task', day: '2026-11-10', title: 'تقرير' }), item({ kind: 'task', day: '2026-11-11', title: 'فاتورة' })];
    await grid('?view=month&day=2026-11-10');
    await waitFor(() => expect(nameOf(cellOf('2026-11-10'))).toContain('بندان'));
    const today = nameOf(cellOf('2026-11-10'));
    expect(today).toContain(fmt.day('2026-11-10'));
    expect(today).toContain(fmt.hijri('2026-11-10'));
    expect(today).toContain('اليوم');
    // and that is the accessible name (content, not a label)
    expect(screen.getByRole('gridcell', { name: new RegExp(fmt.day('2026-11-10')) })).toBe(cellOf('2026-11-10'));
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
      expect(heads[0]?.getAttribute('aria-label') ?? heads[0]?.textContent, weekStart).toBe(first);
      expect(screen.getAllByRole('gridcell').map((c) => c.getAttribute('data-day'))[0], weekStart).toBe(from);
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
    fireEvent.click(cellOf('2026-11-12'));
    const future = await screen.findByRole('region', { name: /^العادات/ });
    await waitFor(() => expect(within(future).getByText('مجدولة')).toBeTruthy());
    expect(within(future).queryByText('لم تُسجَّل')).toBeNull();
    // a stored `missed` is a day not logged, never a new word
    fireEvent.click(cellOf('2026-11-06'));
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
    // the grid is named by that heading (the Gregorian period, and the Hijri one beside it)
    const main = heading?.querySelector('.cal-period-main')?.textContent ?? '';
    expect(screen.getByRole('grid', { name: (name) => name.startsWith(main) })).toBe(table);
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
        .getAllByRole('gridcell')
        .filter((c) => c.getAttribute('aria-current') === 'date')
        .map((c) => c.getAttribute('data-day')),
    ).toEqual([expected]);
    expect(cellOf(expected).getAttribute('aria-selected')).toBe('true');
    expect(cellOf(expected).getAttribute('tabindex')).toBe('0');
    // the span asked for holds that day, and the live sentence is about it
    const asked = server.requests[0];
    expect(asked && asked.from <= expected && expected <= asked.to).toBe(true);
    expect(document.querySelector('.cal-sel')?.textContent).toContain(fmt.day(expected));
  });
});

describe('the keys of the grid (right is the earlier day, as in a right-to-left row)', () => {
  it('ArrowRight steps back a day and ArrowLeft forward, ArrowUp and ArrowDown a week, the cell takes the focus', async () => {
    await grid('?view=month&day=2026-11-10');
    const press = async (key: string, expected: string): Promise<void> => {
      const from = document.activeElement?.getAttribute('role') === 'gridcell' ? document.activeElement : cellOf(dayParam() ?? TODAY);
      fireEvent.keyDown(from as Element, { key });
      await waitFor(() => expect(dayParam(), key).toBe(expected));
      await waitFor(() => expect(document.activeElement?.getAttribute('data-day'), `${key} focus`).toBe(expected));
      expect(screen.getAllByRole('gridcell').filter((c) => c.getAttribute('tabindex') === '0')).toHaveLength(1);
    };
    cellOf('2026-11-10').focus();
    await press('ArrowRight', '2026-11-09');
    await press('ArrowLeft', '2026-11-10');
    await press('ArrowLeft', '2026-11-11');
    await press('ArrowDown', '2026-11-18');
    await press('ArrowUp', '2026-11-11');
    await press('Home', '2026-11-08');
    await press('End', '2026-11-14');
  });

  it('PageDown and PageUp move a month in the month view and clamp the day to the month', async () => {
    await grid('?view=month&day=2026-01-31');
    cellOf('2026-01-31').focus();
    fireEvent.keyDown(cellOf('2026-01-31'), { key: 'PageDown' });
    await waitFor(() => expect(dayParam()).toBe('2026-02-28'));
    fireEvent.keyDown(cellOf('2026-02-28'), { key: 'PageUp' });
    await waitFor(() => expect(dayParam()).toBe('2026-01-28'));
  });

  it('PageDown and PageUp move a week in the week view', async () => {
    await grid('?view=week&day=2026-11-10');
    cellOf('2026-11-10').focus();
    fireEvent.keyDown(cellOf('2026-11-10'), { key: 'PageDown' });
    await waitFor(() => expect(dayParam()).toBe('2026-11-17'));
    fireEvent.keyDown(cellOf('2026-11-17'), { key: 'PageUp' });
    await waitFor(() => expect(dayParam()).toBe('2026-11-10'));
  });

  it('Home and End are the first and last day of the shown week of the person (Monday first)', async () => {
    setCalendar({ weekStart: 'mon' });
    await grid('?view=week&day=2026-11-11');
    cellOf('2026-11-11').focus();
    fireEvent.keyDown(cellOf('2026-11-11'), { key: 'Home' });
    await waitFor(() => expect(dayParam()).toBe('2026-11-09'));
    fireEvent.keyDown(cellOf('2026-11-09'), { key: 'End' });
    await waitFor(() => expect(dayParam()).toBe('2026-11-15'));
  });

  it('Enter and Space select the day of the focused cell and leave the focus on it; there is no Escape binding', async () => {
    await grid('?view=month&day=2026-11-10');
    const cell = cellOf('2026-11-13');
    cell.focus();
    fireEvent.keyDown(cell, { key: 'Enter' });
    await waitFor(() => expect(dayParam()).toBe('2026-11-13'));
    expect(screen.getByRole('heading', { level: 2, name: new RegExp(fmt.day('2026-11-13')) })).toBeTruthy();
    expect(document.activeElement?.getAttribute('data-day')).toBe('2026-11-13');
    fireEvent.keyDown(cellOf('2026-11-13'), { key: ' ' });
    expect(dayParam()).toBe('2026-11-13');
    fireEvent.keyDown(cellOf('2026-11-13'), { key: 'Escape' });
    expect(dayParam()).toBe('2026-11-13');
  });
});
