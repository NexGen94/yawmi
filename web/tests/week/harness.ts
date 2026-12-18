// The «هذا الأسبوع» page's test harness: a server that answers the three readings the page makes
// (`GET /v1/calendar` filtered by the asked days, `GET /v1/tasks`, `GET /v1/goals`), each of which can
// fail on its own, the pinned clock (Tuesday 2026-11-10, 09:00 in Riyadh), the person's calendar
// (Asia/Riyadh, Sunday first) and a wide window. `useWeekHarness()` puts all of it back after each test.

import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, vi } from 'vitest';

import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { setDigits } from '../../src/lib/format';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { type CalendarItem, calendarOut, json, NOW, setViewport } from '../helpers/calendar-fixtures';
import { EMPTY_GOALS, type GoalsOut } from '../helpers/goals-fixtures';
import { type HabitLogOut, type HabitOut, todayOut } from '../helpers/today-fixtures';
import type { GoalTaskOut } from '../tasks/fixtures';

export type Mode = 'ok' | 'network' | 'error' | 'hang';
type Source = 'calendar' | 'tasks' | 'goals';

export interface WeekServer {
  items: CalendarItem[];
  /** The weekly rest days in force the calendar names for the asked days (V3-06). */
  restDays: string[];
  /** `GET /v1/habits` and `GET /v1/habit-logs` (the figures of the habits, V3-06). */
  habits: HabitOut[];
  logs: HabitLogOut[];
  tasks: GoalTaskOut[];
  goals: GoalsOut;
  /** How each reading answers. */
  mode: Record<Source, Mode>;
  /** Sets every reading to `mode`. */
  all(mode: Mode): void;
  /** The (from, to) of every `GET /v1/calendar`, in order. */
  spans: { from: string; to: string }[];
}

const SOURCE: Record<string, Source> = { '/v1/calendar': 'calendar', '/v1/tasks': 'tasks', '/v1/goals': 'goals' };

async function answer(server: WeekServer, url: URL): Promise<Response> {
  const source = SOURCE[url.pathname];
  // the habits and their logs (the figure of each habit for the week), and the day they are read for
  if (url.pathname === '/v1/habits') return json(server.habits);
  if (url.pathname === '/v1/habit-logs') return json({ logs: server.logs });
  if (url.pathname === '/v1/today') return json(todayOut(server.habits));
  if (source === undefined) return json({ detail: 'غير موجود' }, 404);
  const mode = server.mode[source];
  if (mode === 'hang') return new Promise<Response>(() => undefined);
  if (mode === 'network') throw new TypeError('Failed to fetch');
  if (mode === 'error') return json({ detail: 'خطأ' }, 500);
  if (source === 'tasks') return json({ items: server.tasks });
  if (source === 'goals') return json(server.goals);
  const from = url.searchParams.get('from') ?? '';
  const to = url.searchParams.get('to') ?? '';
  server.spans.push({ from, to });
  const rest = server.restDays.filter((d) => d >= from && d <= to);
  return json(calendarOut(from, to, server.items.filter((i) => i.day >= from && i.day <= to), 'sun', rest));
}

export function useWeekHarness(): WeekServer {
  const server: WeekServer = {
    items: [],
    restDays: [],
    habits: [],
    logs: [],
    tasks: [],
    goals: EMPTY_GOALS,
    mode: { calendar: 'ok', tasks: 'ok', goals: 'ok' },
    all(mode) {
      server.mode = { calendar: mode, tasks: mode, goals: mode };
    },
    spans: [],
  };

  beforeEach(() => {
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
    setCalendar({ timeZone: 'Asia/Riyadh', weekStart: 'sun' });
    setViewport(1440);
    server.items = [];
    server.restDays = [];
    server.habits = [];
    server.logs = [];
    server.tasks = [];
    server.goals = EMPTY_GOALS;
    server.all('ok');
    server.spans = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => answer(server, new URL((input as Request).url))),
    );
  });

  afterEach(async () => {
    setDigits('latn');
    resetCalendar();
    await clearOutbox().catch(() => undefined);
    closeDb();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });

  return server;
}
