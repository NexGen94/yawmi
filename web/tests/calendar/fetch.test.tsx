// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { describe, expect, it } from 'vitest';

import { toOrdinal } from '../../src/domain/days';
import CalendarPage from '../../src/pages/calendar';
import { setViewport, useCalendarHarness } from '../helpers/calendar-fixtures';

// One request per visible span, never more than 62 days (the server's cap), and the span in the
// address: the view and the day survive a reload.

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

const span = (r: { from: string; to: string }): number => toOrdinal(r.to) - toOrdinal(r.from);

describe('the span of a request', () => {
  it('fetch_span_never_exceeds_62_days', async () => {
    const cases: { search: string; days: number; from: string; to: string }[] = [
      { search: '?view=week&day=2026-11-10', days: 7, from: '2026-11-08', to: '2026-11-14' },
      // November 2026 starts on a Sunday: five rows
      { search: '?view=month&day=2026-11-10', days: 35, from: '2026-11-01', to: '2026-12-05' },
      // August 2026 starts on a Saturday and ends on a Monday: six rows, the widest a month can be
      { search: '?view=month&day=2026-08-15', days: 42, from: '2026-07-26', to: '2026-09-05' },
      { search: '?view=agenda&day=2026-11-10', days: 14, from: '2026-11-10', to: '2026-11-23' },
    ];
    for (const { search, days, from, to } of cases) {
      server.requests.length = 0;
      const view = await open(search);
      await waitFor(() => expect(server.requests.length, search).toBeGreaterThan(0));
      const request = server.requests[0];
      expect(request, search).toEqual({ from, to, search: expect.stringContaining('from=') });
      expect(span(request ?? { from, to: from }), search).toBe(days - 1);
      expect(span(request ?? { from, to: from }), search).toBeLessThanOrEqual(61);
      view.unmount();
    }
  });

  it('asks for every kind and filters nothing on the client', async () => {
    await open('?view=week&day=2026-11-10');
    await waitFor(() => expect(server.requests.length).toBeGreaterThan(0));
    const search = new URLSearchParams(server.requests[0]?.search);
    expect([...search.keys()].sort()).toEqual(['from', 'to']);
  });

  it('a step to the next period asks for that period only', async () => {
    await open('?view=week&day=2026-11-10');
    await screen.findByRole('table');
    server.requests.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'الأسبوع التالي' }));
    await waitFor(() => expect(server.requests.map((r) => `${r.from}..${r.to}`)).toEqual(['2026-11-15..2026-11-21']));
  });
});

describe('the address is the state', () => {
  it('url_state_round_trip', async () => {
    // an address with a view and a day shows exactly that
    server.requests.length = 0;
    const first = await open('?view=agenda&day=2026-11-10');
    // the 14 day sections of the agenda (the period above them is a heading too, since W12 fix round 1, and
    // it is drawn at once: no Hijri setting is waited for any more, D-159, so the sections are waited for)
    const agendaSections = (): HTMLElement[] => screen.queryAllByRole('heading', { level: 2 }).filter((h) => h.closest('.cal-ag') !== null);
    await waitFor(() => expect(agendaSections()).toHaveLength(14));
    const sections = agendaSections();
    expect(sections).toHaveLength(14);
    expect(sections[0]?.textContent).toContain('10');
    expect(screen.queryByRole('table')).toBeNull();
    await waitFor(() => expect(server.requests[0]?.from).toBe('2026-11-10'));
    first.unmount();

    // a bad address falls back to the view of the width and to today, without a throw
    setViewport(390);
    const phone = await open('?view=bogus&day=nope');
    const week = await screen.findByRole('table');
    expect(screen.getAllByRole('cell')).toHaveLength(7);
    expect(week.getAttribute('data-view')).toBe('week');
    expect(screen.getAllByRole('cell').find((c) => c.querySelector('button.cal-day')?.getAttribute('aria-pressed') === 'true')?.getAttribute('data-day')).toBe('2026-11-10');
    phone.unmount();

    setViewport(1440);
    const desk = await open('?view=bogus&day=nope');
    const month = await screen.findByRole('table');
    expect(month.getAttribute('data-view')).toBe('month');
    expect(screen.getAllByRole('cell')).toHaveLength(35);
    desk.unmount();
  });

  it('writes the view and the day it moved to, so a reload and Back keep them', async () => {
    await open('?view=month&day=2026-11-10');
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('radio', { name: 'أجندة' }));
    await waitFor(() => expect(new URLSearchParams(location.search).get('view')).toBe('agenda'));
    fireEvent.click(screen.getByRole('button', { name: 'الأيام التالية' }));
    await waitFor(() => expect(new URLSearchParams(location.search).get('day')).toBe('2026-11-24'));
    fireEvent.click(screen.getByRole('button', { name: 'اليوم' }));
    await waitFor(() => expect(new URLSearchParams(location.search).get('day')).toBeNull());
  });

  it('an impossible day (2026-02-30) is a bad day, not a throw', async () => {
    await open('?view=week&day=2026-02-30');
    await screen.findByRole('table');
    expect(screen.getAllByRole('cell').find((c) => c.querySelector('button.cal-day')?.getAttribute('aria-pressed') === 'true')?.getAttribute('data-day')).toBe('2026-11-10');
  });
});
