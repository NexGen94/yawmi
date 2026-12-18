// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it } from 'vitest';

import { scopeTicket, writeCache } from '../../src/data/cache';
import CalendarPage from '../../src/pages/calendar';
import { calendarKey } from '../../src/pages/calendar/data';
import { calendarOut, habit, item, useCalendarHarness } from '../helpers/calendar-fixtures';

// The five states of the page: loading (the shape of the page), error and offline (the saved copy
// stays on screen), empty (a calm sentence; the dates are still drawn) and success.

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

const WEEK = '?view=week&day=2026-11-10';

/** The day panel: the week cells repeat a task's title for the eye, so the words are read from here. */
const panel = async (): Promise<ReturnType<typeof within>> => {
  await screen.findByRole('table');
  return within(document.querySelector('.cal-panel') as HTMLElement);
};
const SAVED = calendarOut('2026-11-08', '2026-11-14', [habit('2026-11-10', 'done', 'كوب ماء'), item({ kind: 'task', day: '2026-11-10', title: 'تقرير الأسبوع' })]);

describe('states_render', () => {
  it('loading: a skeleton in the shape of the page, announced once, and the controls already there', async () => {
    server.mode = 'hang';
    await open(WEEK);
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(0);
    expect(screen.queryByRole('table')).toBeNull();
    // the period and the switches do not wait for the data
    expect(screen.getByRole('group', { name: 'التنقل في التقويم' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'أسبوع' })).toBeTruthy();
  });

  it('success: the items of the day are in the panel', async () => {
    server.items = [habit('2026-11-10', 'done', 'كوب ماء'), item({ kind: 'task', day: '2026-11-10', title: 'تقرير الأسبوع' })];
    await open(WEEK);
    expect(await (await panel()).findByText('كوب ماء')).toBeTruthy();
    expect((await panel()).getByText('تقرير الأسبوع')).toBeTruthy();
    expect(document.querySelectorAll('.skeleton')).toHaveLength(0);
  });

  it('error with a saved copy: the saved items and a retry button, with the cause said calmly', async () => {
    await writeCache(calendarKey('2026-11-08', '2026-11-14'), SAVED, scopeTicket());
    server.mode = 'error';
    await open(WEEK);
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(await (await panel()).findByText('تقرير الأسبوع')).toBeTruthy();
    expect(screen.getByText('نسخة محفوظة')).toBeTruthy();
    // the retry asks again, and a good answer clears the alert
    server.mode = 'ok';
    server.items = SAVED.items;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(await (await panel()).findByText('تقرير الأسبوع')).toBeTruthy();
  });

  it('error with no saved copy: the retry button and no grid of marks', async () => {
    server.mode = 'error';
    await open(WEEK);
    expect(await screen.findByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(screen.queryByText('نسخة محفوظة')).toBeNull();
  });

  it('offline with a saved copy: the saved items and the note «نسخة محفوظة · بلا اتصال»', async () => {
    await writeCache(calendarKey('2026-11-08', '2026-11-14'), SAVED, scopeTicket());
    server.mode = 'network';
    await open(WEEK);
    expect(await screen.findByText('نسخة محفوظة · بلا اتصال')).toBeTruthy();
    expect((await panel()).getByText('تقرير الأسبوع')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offline with no copy says so and offers a retry', async () => {
    server.mode = 'network';
    await open(WEEK);
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });

  it('empty: the calm sentence, with the dates still drawn and no item in the panel', async () => {
    server.items = [];
    await open(WEEK);
    expect(await screen.findByText('لا شيء في هذه الفترة. الأيام الفارغة طبيعية.')).toBeTruthy();
    expect(screen.getAllByRole('cell')).toHaveLength(7);
    expect(screen.getByText('لا شيء في هذا اليوم.')).toBeTruthy();
  });

  it('an agenda with nothing says so once, and each day says «لا شيء»', async () => {
    server.items = [];
    await open('?view=agenda&day=2026-11-10');
    expect(await screen.findByText('لا شيء في هذه الفترة. الأيام الفارغة طبيعية.')).toBeTruthy();
    expect(screen.getAllByText('لا شيء').length).toBe(14);
  });

  it('the grid is not replaced by the skeleton when the span changes: the focused cell stays', async () => {
    server.items = [habit('2026-11-10', 'done')];
    await open(WEEK);
    await screen.findByRole('table');
    screen.getAllByRole('cell')[2]?.querySelector<HTMLButtonElement>('button.cal-day')?.focus();
    server.mode = 'hang';
    fireEvent.click(screen.getByRole('button', { name: 'الأسبوع التالي' }));
    await waitFor(() => expect(screen.getByRole('table').getAttribute('aria-busy')).toBe('true'));
    expect(screen.getAllByRole('cell')).toHaveLength(7);
    expect(document.querySelectorAll('.cal-m').length).toBe(document.querySelectorAll('.cal-legend .cal-m').length);
  });
});
