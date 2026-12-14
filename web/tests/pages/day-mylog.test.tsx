// @vitest-environment happy-dom
// V2-P5 (2ب): «سجلي» at /day/log, from GET /v1/journal with the unsent saves laid over it.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { saveJournal } from '../../src/data/events';
import DayLogPage, { LOG_DAYS } from '../../src/pages/day/log';
import { closeDb } from '../../src/sync/outbox';
import { entry, go, json, NOW, offline } from './day-helpers';

vi.mock('../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

const JOURNAL = [
  entry('2026-11-10', 'morning', { priorities: [], enthusiasm: 'عالٍ', gratitude: ['القهوة'] }),
  entry('2026-11-09', 'morning', { priorities: [], enthusiasm: 'جلسة تركيز طويلة', gratitude: [] }),
  entry('2026-11-08', 'evening', { gratitude: ['العائلة'] }),
  entry('2026-11-07', 'evening', { win: 'لا شيء من الاثنين' }),
];

let calls: URL[];
function serve(handler: () => Response | Promise<Response> = () => json({ entries: JOURNAL })) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
      calls.push(url);
      if (url.pathname === '/v1/journal') return handler();
      return json({ detail: 'not found' }, 404);
    }),
  );
}

function open(path = '/day/log') {
  go(path);
  return render(
    <LocationProvider>
      <Router>{[<Route key="log" path="/day/log" component={DayLogPage} />]}</Router>
    </LocationProvider>,
  );
}

const days = (): string[] => [...document.querySelectorAll('.log-date')].map((h) => h.textContent ?? '');

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('«سجلي» (/day/log)', () => {
  it('reads ninety days of the journal in one request and lists the days with something, newest first', async () => {
    serve();
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'الحماس والامتنان' })).toBeTruthy();
    await waitFor(() => expect(days()).toHaveLength(3));
    const asked = calls.find((u) => u.pathname === '/v1/journal');
    expect(asked?.searchParams.get('to')).toBe('2026-11-10');
    expect(asked?.searchParams.get('from')).toBe('2026-08-13');
    expect(LOG_DAYS).toBe(90);
    expect(screen.getByText('عالٍ (4 من 5)')).toBeTruthy();
    expect(screen.getByText('جلسة تركيز طويلة')).toBeTruthy();
    expect(screen.getByText('3 يوماً معروضاً من آخر 90 يوماً')).toBeTruthy();
  });

  it('the filter keeps the enthusiasm or the gratitude, and is written in the address', async () => {
    serve();
    open();
    await waitFor(() => expect(days()).toHaveLength(3));
    fireEvent.click(screen.getByRole('radio', { name: 'الامتنان' }));
    await waitFor(() => expect(days()).toHaveLength(2));
    expect(location.search).toBe('?show=grat');
    expect(screen.queryByText(/عالٍ/)).toBeNull();
    // the line belongs to the enthusiasm: it is not drawn under «الامتنان»
    expect(screen.queryByRole('img', { name: /الحماس في آخر ثلاثين يوماً/ })).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: 'الحماس' }));
    await waitFor(() => expect(location.search).toBe('?show=enth'));
    expect(days()).toHaveLength(2);
    expect(screen.queryByText('العائلة')).toBeNull();
  });

  it('opens on the filter of the address', async () => {
    serve();
    open('/day/log?show=enth');
    await waitFor(() => expect(days()).toHaveLength(2));
    expect(screen.getByRole('radio', { name: 'الحماس' }).getAttribute('aria-checked')).toBe('true');
  });

  it('draws the line of thirty days with its sentence, one point a chosen day', async () => {
    serve();
    open();
    const line = await screen.findByRole('img', { name: 'الحماس في آخر ثلاثين يوماً: 1 من 30 يوماً، آخرها عالٍ' });
    expect(line.querySelectorAll('circle')).toHaveLength(1);
    // one point alone draws no segment: there is nothing to join it to
    expect(line.querySelectorAll('polyline')).toHaveLength(0);
  });

  it('says when there is nothing yet, and where it is written', async () => {
    serve(() => json({ entries: [] }));
    open();
    expect(await screen.findByText('لا شيء مسجّل بعد. يُكتب الحماس والامتنان في يومية الصباح.')).toBeTruthy();
  });

  it('shows a save that has not been sent yet', async () => {
    serve(() => json({ entries: [] }));
    await saveJournal('morning', { priorities: [], planned_minutes: null, enthusiasm: 'متوسط', gratitude: ['النوم'], note: null }, '2026-11-10');
    open();
    expect(await screen.findByText('متوسط (3 من 5)')).toBeTruthy();
    expect(within(document.querySelector('.log-days') as HTMLElement).getByText('النوم')).toBeTruthy();
  });

  it('offline with no copy says so, with a retry', async () => {
    serve(offline);
    open();
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
  });
});
