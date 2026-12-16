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
    expect(screen.getByText('المعروض 3 أيام من آخر 90 يوماً')).toBeTruthy();
  });

  it('the filter keeps the enthusiasm or the gratitude, and is written in the address', async () => {
    serve();
    open();
    await waitFor(() => expect(days()).toHaveLength(3));
    fireEvent.click(screen.getByRole('radio', { name: 'الامتنان' }));
    await waitFor(() => expect(days()).toHaveLength(2));
    expect(location.search).toBe('?show=grat');
    // V3-05: looked for in the list only: the key under the line now names «5 عالٍ جداً» (was the whole page)
    expect(within(document.querySelector('.log-list') as HTMLElement).queryByText(/عالٍ/)).toBeNull();
    // V3-05 (plan 3.2): the line stays drawn under «الامتنان»: the filter is the list's, the line is the page's.
    // Was: the line was not drawn under «الامتنان».
    expect(screen.getByRole('img', { name: /الحماس في آخر ثلاثين يوماً/ })).toBeTruthy();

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
    // GPT review r1 (minor): the line keeps its height on a phone (it shrank to about 48px at 390, and the five
    // figures of its axis were cramped): it stretches to the box, and its points are round caps that a stretch
    // does not distort (was a circle)
    expect(line.getAttribute('preserveAspectRatio')).toBe('none');
    const dots = line.querySelectorAll('line.log-dot');
    expect(dots).toHaveLength(1);
    expect(dots[0]?.getAttribute('x1')).toBe(dots[0]?.getAttribute('x2'));
    expect(dots[0]?.getAttribute('y1')).toBe(dots[0]?.getAttribute('y2'));
    expect(line.querySelectorAll('circle')).toHaveLength(0);
    // one point alone draws no segment: there is nothing to join it to
    expect(line.querySelectorAll('polyline')).toHaveLength(0);
  });

  // V3-05 (plan 3.2, the empty state): «لا تسجيلات حماس أو امتنان بعد» with the way to the morning. Was: the line
  // «لا شيء مسجّل بعد. يُكتب الحماس والامتنان في يومية الصباح.» without a link.
  it('says when there is nothing yet, with the way to the morning', async () => {
    serve(() => json({ entries: [] }));
    open();
    expect(await screen.findByText('لا تسجيلات حماس أو امتنان بعد')).toBeTruthy();
    const main = screen.getByText('لا تسجيلات حماس أو امتنان بعد').closest('.state-empty, .log-empty-state') as HTMLElement;
    expect(within(main).getByRole('link', { name: 'يومية الصباح' }).getAttribute('href')).toBe('/day/morning');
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

describe('«الحماس والامتنان» in the v3 layout (V3-05, plan 3.2)', () => {
  it('the head offers «يومية الصباح»', async () => {
    serve();
    open();
    await screen.findByRole('heading', { level: 1, name: 'الحماس والامتنان' });
    const head = document.querySelector('.log-head') as HTMLElement;
    expect(within(head).getByRole('link', { name: 'يومية الصباح' }).getAttribute('href')).toBe('/day/morning');
  });

  it('the card of thirty days says the average and the gratitude days in its head', async () => {
    serve(() =>
      json({
        entries: [
          entry('2026-11-10', 'morning', { priorities: [], enthusiasm: 'عالٍ', gratitude: ['القهوة'] }),
          entry('2026-11-08', 'morning', { priorities: [], enthusiasm: 'متوسط', gratitude: [] }),
          entry('2026-11-07', 'evening', { gratitude: ['العائلة'] }),
          // older than thirty days: in the list, not in the card
          entry('2026-09-01', 'morning', { priorities: [], enthusiasm: 'منخفض', gratitude: ['قديم'] }),
        ],
      }),
    );
    open();
    const card = await screen.findByRole('region', { name: 'الحماس خلال آخر 30 يوماً' });
    expect(within(card).getByText('المتوسط 3.5 من 5 · الامتنان في 2 من 30 يوماً')).toBeTruthy();
  });

  it('the line has an axis of 1 to 5 and a key that names both ends in the words of the scale', async () => {
    serve();
    open();
    const card = await screen.findByRole('region', { name: 'الحماس خلال آخر 30 يوماً' });
    const axis = [...card.querySelectorAll('.log-y')].map((t) => t.textContent);
    expect(axis).toEqual(['5', '4', '3', '2', '1']);
    expect(within(card).getByText('1 منخفض جداً')).toBeTruthy();
    expect(within(card).getByText('5 عالٍ جداً')).toBeTruthy();
  });

  it('the days are grouped under their Gregorian month, newest first', async () => {
    serve(() =>
      json({
        entries: [
          entry('2026-11-10', 'morning', { priorities: [], enthusiasm: 'عالٍ', gratitude: [] }),
          entry('2026-10-20', 'evening', { gratitude: ['أكتوبر'] }),
          entry('2026-10-02', 'evening', { gratitude: ['بداية أكتوبر'] }),
        ],
      }),
    );
    open();
    await waitFor(() => expect(days()).toHaveLength(3));
    const months = [...document.querySelectorAll('.log-month-h')].map((h) => h.textContent);
    expect(months).toEqual(['نوفمبر 2026', 'أكتوبر 2026']);
    const october = (document.querySelectorAll('.log-month')[1] as HTMLElement);
    expect(within(october).getAllByRole('heading', { level: 4 })).toHaveLength(2);
  });

  it('the filter sits under the card of thirty days, over the list', async () => {
    serve();
    open();
    const card = await screen.findByRole('region', { name: 'الحماس خلال آخر 30 يوماً' });
    const filter = screen.getByRole('radiogroup', { name: 'عرض' });
    // eslint-disable-next-line no-bitwise
    expect(card.compareDocumentPosition(filter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
