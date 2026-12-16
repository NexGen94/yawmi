// @vitest-environment happy-dom
// V3-05 (plan 3.2, D-171 #15): the morning in two columns, the priorities first, a sticky save bar that turns
// into «بدء تركيز N دقيقة» once the morning is saved and opens /focus with the minutes chosen, and the morning
// insight asked for by its button only.
import 'fake-indexeddb/auto';

import { fireEvent, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeDraft } from '../../src/pages/day/draft';
import { focusHref, focusMinutes } from '../../src/pages/day/focus-link';
import { closeDb } from '../../src/sync/outbox';
import { click, DAY, entry, NOW, offline, openDay, pendingOf, stubApi, type } from './day-helpers';

// the one-session start of the focus (V3-02): stubbed, so the test sees what the morning asks of it
const begin = vi.hoisted(() => vi.fn());
vi.mock('../../src/focus/start', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/focus/start')>();
  return { ...original, beginFocus: begin };
});

vi.mock('../../src/sync/outbox', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/sync/outbox')>();
  return { ...original, scheduleFlush: vi.fn() };
});

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  begin.mockReset();
  begin.mockResolvedValue({ startedAt: NOW, plannedMinutes: 90 });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openMorning(data: Parameters<typeof stubApi>[0] = {}) {
  const api = stubApi(data);
  await openDay('/day/morning');
  await screen.findByRole('button', { name: 'حفظ الصباح' });
  return api;
}

const dock = (): HTMLElement => screen.getByRole('region', { name: 'حفظ الصباح' });

describe('focusMinutes', () => {
  it('keeps a positive figure and reads 0, a negative or no figure as unplanned', () => {
    expect(focusMinutes(50)).toBe(50);
    expect(focusMinutes(0)).toBeNull();
    expect(focusMinutes(-5)).toBeNull();
    expect(focusMinutes(null)).toBeNull();
    expect(focusHref(0)).toBe('/focus');
  });
});

describe('focusHref', () => {
  it('hands the minutes on as ?minutes=N, or opens /focus as it is without a figure', () => {
    expect(focusHref(90)).toBe('/focus?minutes=90');
    expect(focusHref(null)).toBe('/focus');
  });
});

describe('the morning in two columns, the priorities first', () => {
  it('the priorities come before the tasks of the day, and the minutes, the enthusiasm and gratitude, and the journal follow', async () => {
    await openMorning();
    const order = ['الأولويات', 'الدقائق المقررة للتركيز', 'الحماس والامتنان', 'اليومية'].map((name) =>
      screen.getByRole('heading', { name }),
    );
    for (let i = 1; i < order.length; i += 1) {
      // eslint-disable-next-line no-bitwise
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(document.querySelector('.day-cols .day-col:first-child')?.contains(order[0]!)).toBe(true);
    expect(document.querySelector('.day-cols .day-col:last-child')?.contains(order[1]!)).toBe(true);
  });

  it('the journal is folded by default', async () => {
    await openMorning();
    expect(screen.getByLabelText('اليومية').closest('details')?.open).toBe(false);
  });
});

describe('the save bar', () => {
  it('says what will be saved, and «حفظ الصباح» saves', async () => {
    await openMorning();
    type('الأولوية 1', 'مراجعة الفصل');
    fireEvent.click(within(screen.getByRole('group', { name: 'الدقائق المقررة' })).getByRole('button', { name: '90' }));
    expect(within(dock()).getByText(/1 أولوية/)).toBeTruthy();
    expect(within(dock()).getByText(/90 دقيقة/)).toBeTruthy();
    fireEvent.click(within(dock()).getByRole('button', { name: 'حفظ الصباح' }));
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
  });

  it('once saved it offers «بدء تركيز 90 دقيقة» to /focus with those minutes; an edit makes «حفظ الصباح» the step again', async () => {
    await openMorning();
    fireEvent.click(within(screen.getByRole('group', { name: 'الدقائق المقررة' })).getByRole('button', { name: '90' }));
    click('حفظ الصباح');
    const start = await within(dock()).findByRole('link', { name: 'بدء تركيز 90 دقيقة' });
    expect(start.getAttribute('href')).toBe('/focus?minutes=90');
    // saved: «حفظ الصباح» stays, quiet, so editing is still open
    expect(within(dock()).getByRole('button', { name: 'حفظ الصباح' }).classList.contains('btn-quiet')).toBe(true);
    type('الأولوية 1', 'سطر جديد');
    await waitFor(() => expect(within(dock()).queryByRole('link', { name: /بدء تركيز/ })).toBeNull());
    expect(within(dock()).getByRole('button', { name: 'حفظ الصباح' }).classList.contains('btn-primary')).toBe(true);
  });

  it('«بدء تركيز 90 دقيقة» starts the session itself with those minutes (one session at a time) and opens /focus', async () => {
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], gratitude: [], planned_minutes: 90 })] });
    const pushes = vi.spyOn(history, 'pushState');
    const start = await within(dock()).findByRole('link', { name: 'بدء تركيز 90 دقيقة' });
    // a second press while the start runs starts nothing more
    fireEvent.click(start);
    fireEvent.click(start);
    await waitFor(() => expect(location.pathname).toBe('/focus'));
    expect(begin).toHaveBeenCalledTimes(1);
    expect(begin).toHaveBeenCalledWith({ minutes: 90 });
    expect(location.search).toBe('');
    // the router never followed the link itself first (its window listener ignores preventDefault)
    expect(pushes.mock.calls.map((c) => String(c[2]))).toEqual(['/focus']);
    pushes.mockRestore();
  });

  it('when a session already runs (or the start is refused) it opens /focus with the minutes, starting nothing', async () => {
    begin.mockResolvedValue(null);
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], gratitude: [], planned_minutes: 90 })] });
    fireEvent.click(await within(dock()).findByRole('link', { name: 'بدء تركيز 90 دقيقة' }));
    await waitFor(() => expect(location.pathname).toBe('/focus'));
    expect(location.search).toBe('?minutes=90');
  });

  // GPT review r1 #1: 0 is a valid saved figure, but no session of 0 minutes is offered or started
  it('a saved morning with 0 planned minutes takes the unplanned path: «بدء تركيز» to /focus, nothing started', async () => {
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], gratitude: [], planned_minutes: 0 })] });
    const start = await within(dock()).findByRole('link', { name: 'بدء تركيز' });
    expect(start.getAttribute('href')).toBe('/focus');
    fireEvent.click(start);
    await waitFor(() => expect(location.pathname).toBe('/focus'));
    expect(begin).not.toHaveBeenCalled();
  });

  it('a saved morning without planned minutes offers «بدء تركيز» to /focus as it is', async () => {
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], gratitude: [], planned_minutes: null })] });
    const start = await within(dock()).findByRole('link', { name: 'بدء تركيز' });
    expect(start.getAttribute('href')).toBe('/focus');
  });

  it('a saved morning with an unsaved edit kept from before a reload offers «حفظ الصباح», not the saved minutes', async () => {
    writeDraft(DAY, 'morning', {
      slots: [
        { title: '', source_id: null, goal_ref: null, mode: 'own' },
        { title: '', source_id: null, goal_ref: null, mode: 'own' },
        { title: '', source_id: null, goal_ref: null, mode: 'own' },
      ],
      planned: 90,
      level: null,
      enthusiasm: '',
      gratitude: [''],
      note: '',
    });
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], gratitude: [], planned_minutes: 60 })] });
    expect(within(dock()).queryByRole('link', { name: /بدء تركيز/ })).toBeNull();
    expect(within(dock()).getByRole('button', { name: 'حفظ الصباح' }).classList.contains('btn-primary')).toBe(true);
  });

  it('a saved morning with planned minutes offers them at once', async () => {
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], gratitude: [], planned_minutes: 60 })] });
    const start = await within(dock()).findByRole('link', { name: 'بدء تركيز 60 دقيقة' });
    expect(start.getAttribute('href')).toBe('/focus?minutes=60');
  });
});

describe('the states of the morning (plan 3.2)', () => {
  it('offline: «اقتراح أولويات» waits for the connection, says so, and asks nothing', async () => {
    const api = stubApi({}, { today: offline, journal: offline, mood: offline });
    await openDay('/day/morning');
    const button = await screen.findByRole('button', { name: 'اقتراح أولويات' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('الاقتراح ينتظر الاتصال')).toBeTruthy();
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.calls.filter((u) => u.pathname === '/v1/insights/morning')).toHaveLength(0);
  });

  it('first run: a quiet note that the priorities alone are enough to start the day', async () => {
    await openMorning({ journal: [] });
    expect(screen.getByText('أول يوم في يومي · الأولويات وحدها تكفي لبدء اليوم')).toBeTruthy();
  });

  it('not the first run: no such note', async () => {
    await openMorning({ journal: [entry('2026-11-09', 'morning', { priorities: [], gratitude: [] })] });
    expect(screen.queryByText(/أول يوم في يومي/)).toBeNull();
  });
});

describe('the planned minutes: the five chips and a custom figure (plan 3.2)', () => {
  it('«مخصص» opens a field; the figure is held to 5..180 by fives, shown in the bar and saved', async () => {
    await openMorning();
    fireEvent.click(screen.getByRole('button', { name: 'مخصص' }));
    expect(screen.getByRole('button', { name: 'مخصص' }).getAttribute('aria-pressed')).toBe('true');
    type('دقائق مخصصة', '45');
    expect(within(dock()).getByText(/45 دقيقة/)).toBeTruthy();
    click('حفظ الصباح');
    await waitFor(async () => expect(await pendingOf('journal_saved')).toHaveLength(1));
    expect(((await pendingOf('journal_saved'))[0]?.payload as { answers: { planned_minutes: number } }).answers.planned_minutes).toBe(45);
  });

  it('a saved figure that is not a chip opens with «مخصص» chosen and the figure in its field', async () => {
    await openMorning({ journal: [entry(DAY, 'morning', { priorities: [], gratitude: [], planned_minutes: 45 })] });
    expect(screen.getByRole('button', { name: 'مخصص' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByLabelText('دقائق مخصصة') as HTMLInputElement).value).toBe('45');
  });

  it('a chip after «مخصص» closes the field and takes the chip', async () => {
    await openMorning();
    fireEvent.click(screen.getByRole('button', { name: 'مخصص' }));
    fireEvent.click(screen.getByRole('button', { name: '60' }));
    expect(screen.queryByLabelText('دقائق مخصصة')).toBeNull();
    expect(within(dock()).getByText(/60 دقيقة/)).toBeTruthy();
  });
});

// GPT review r1 (minor): while the day is read, the placeholder has the two columns of the form
describe('the loading placeholder', () => {
  it('draws the two columns of the form', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    await openDay('/day/morning');
    const columns = document.querySelectorAll('.day-skeleton .day-col');
    expect(columns).toHaveLength(2);
  });
});
