// The calendar page's test harness: the W5 response typed from the schema, a server that answers
// `GET /v1/calendar` (filtering by the requested days, as the real one does), the viewport stub and the
// pinned clock. Every calendar test starts at Tuesday 2026-11-10, 09:00 in Riyadh, with the person's
// zone Asia/Riyadh, Sunday as the first day, and a desktop-wide window; `useCalendarHarness()` puts all
// of it back after each test.

import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, vi } from 'vitest';

import type { components } from '../../src/api/schema';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { setDigits } from '../../src/lib/format';
import { fromOrdinal, toOrdinal } from '../../src/domain/days';
import type { WeekStart } from '../../src/domain/types';
import { closeDb } from '../../src/sync/outbox';
import { type HabitLogOut, type HabitOut, todayOut } from './today-fixtures';

export type CalendarItem = components['schemas']['CalendarItem'];
export type CalendarOut = components['schemas']['CalendarOut'];

/** The instant every calendar test pins: Tuesday 10 November 2026, 09:00 in Riyadh. */
export const NOW = '2026-11-10T09:00:00+03:00';
export const TODAY = '2026-11-10';

/** A's appointment on the 10th, as `GET /v1/appointments` answers it: «طبيب», 09:00 to 10:00, a note and one alert. */
export const APPOINTMENT_ID = '0190f0f0-0000-7000-8000-000000000001';
export const APPOINTMENT = {
  id: APPOINTMENT_ID,
  title: 'طبيب',
  starts_at: '2026-11-10T09:00:00+03:00',
  ends_at: '2026-11-10T10:00:00+03:00',
  all_day: false,
  tz: 'Asia/Riyadh',
  note: 'الملف الأزرق',
  alert_minutes: [30],
  created_at: '2026-11-01T06:00:00Z',
  updated_at: '2026-11-01T06:00:00Z',
};

export interface ItemSpec {
  kind: CalendarItem['kind'];
  day: string;
  status?: CalendarItem['status'];
  title?: string;
  source?: string;
  start?: string | null;
  minutes?: number | null;
  goal_ref?: string | null;
  /** V3-06: the weekly rest day in force on the item's day applies to this habit. */
  rest?: boolean;
}

/** One calendar item, with the id the server builds (`kind:source_ref:day`). */
export function item(spec: ItemSpec): CalendarItem {
  const source = spec.source ?? spec.title ?? spec.kind;
  const status: CalendarItem['status'] =
    spec.status ?? (spec.kind === 'journal' ? 'written' : spec.kind === 'habit' ? 'done' : spec.kind === 'task' || spec.kind === 'milestone' ? 'open' : 'done');
  return {
    category: null,
    day: spec.day,
    end: null,
    goal_ref: spec.goal_ref ?? null,
    id: `${spec.kind}:${source}:${spec.day}`,
    kind: spec.kind,
    minutes: spec.minutes ?? null,
    part: spec.kind === 'journal' ? 'morning' : null,
    rest: spec.rest ?? false,
    source_ref: source,
    start: spec.start ?? null,
    status,
    title: spec.title ?? `عنصر ${spec.kind}`,
  };
}

export const habit = (day: string, status: CalendarItem['status'], title = 'كوب ماء', source = 'water'): CalendarItem =>
  item({ kind: 'habit', day, status, title, source });

/** The reply of `GET /v1/calendar` for the days `from..to` holding `items`. `restDays` are the days of
 *  the range that are the weekly rest day in force (V3-06); the server sends them, so a test that leaves
 *  them out gets none. */
export function calendarOut(from: string, to: string, items: CalendarItem[], weekStart: WeekStart = 'sun', restDays: string[] = []): CalendarOut {
  return { days: toOrdinal(to) - toOrdinal(from) + 1, from, items, rest_days: restDays, to, tz: 'Asia/Riyadh', week_start: weekStart };
}

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export type Mode = 'ok' | 'network' | 'error' | 'hang';

export interface Harness {
  fetchMock: ReturnType<typeof vi.fn>;
  /** The (from, to) of every request to `/v1/calendar`, in order. */
  requests: { from: string; to: string; search: string }[];
  /** What the server holds; only the requested days are sent back. */
  items: CalendarItem[];
  /** The weekly rest days in force the server names (V3-06); only the requested days are sent back. */
  restDays: string[];
  /** `GET /v1/habits` and `/v1/habit-logs` (the day panel's «يوم راحة لهذا اليوم», V3-06). */
  habits: HabitOut[];
  logs: HabitLogOut[];
  mode: Mode;
}

/** `(min-width: Npx)`, `(max-width: Npx)` and an `and` of them, evaluated against `width`; any other
 *  query (pointer, motion, colour scheme) does not match. */
function evaluates(query: string, width: number): boolean {
  // split on the word «and» (a linear pattern: `\s+and\s+` can backtrack on long runs of spaces)
  const parts = query.split(/\band\b/i);
  return parts.every((part) => {
    const m = /\((min|max)-width:\s*(\d+)px\)/.exec(part);
    if (!m) return false;
    return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
  });
}

/** The window is `width` pixels wide, for `matchMedia` and `innerWidth`. */
export function setViewport(width: number): void {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: evaluates(query, width),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

/** Registers the hooks that pin the clock, the prefs and the window, and routes `fetch` to a fake
 *  calendar server. Call it once at the top of a test file; read the returned object inside tests. */
export function useCalendarHarness(): Harness {
  const harness: Harness = { fetchMock: vi.fn(), requests: [], items: [], restDays: [], habits: [], logs: [], mode: 'ok' };

  beforeEach(() => {
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    setCalendar({ timeZone: 'Asia/Riyadh', weekStart: 'sun' });
    setViewport(1440);
    harness.requests = [];
    harness.items = [];
    harness.restDays = [];
    harness.habits = [];
    harness.logs = [];
    harness.mode = 'ok';
    harness.fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL((input as Request).url);
      if (url.pathname === '/v1/habits') return json(harness.habits);
      if (url.pathname === '/v1/habit-logs') return json({ logs: harness.logs });
      if (url.pathname === '/v1/today') return json(todayOut(harness.habits));
      if (url.pathname !== '/v1/calendar') return json({ detail: 'غير موجود' }, 404);
      const from = url.searchParams.get('from') ?? '';
      const to = url.searchParams.get('to') ?? '';
      harness.requests.push({ from, to, search: url.search });
      if (harness.mode === 'hang') return new Promise<Response>(() => undefined);
      if (harness.mode === 'network') throw new TypeError('Failed to fetch');
      if (harness.mode === 'error') return json({ detail: 'خطأ' }, 500);
      const rest = harness.restDays.filter((d) => d >= from && d <= to);
      return json(calendarOut(from, to, harness.items.filter((i) => i.day >= from && i.day <= to), 'sun', rest));
    });
    vi.stubGlobal('fetch', harness.fetchMock);
  });

  afterEach(() => {
    setDigits('latn');
    resetCalendar();
    closeDb();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });

  return harness;
}

/** The days from `first` to `last`, both included. */
export function daysBetween(first: string, last: string): string[] {
  const out: string[] = [];
  for (let o = toOrdinal(first); o <= toOrdinal(last); o++) out.push(fromOrdinal(o));
  return out;
}
