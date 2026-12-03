// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../src/app';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { fmt, setDigits } from '../../src/lib/format';
import { closeDb, enqueue } from '../../src/sync/outbox';
import { json, settings } from '../helpers/ai-fixtures';
import { item, logPage, queryOf, serveJournalTab } from '../helpers/journal-log-fixtures';

// The journal tab of the review page (W13, A): the day log read from the server, a page at a time
// (`GET /v1/journal/log`), with the number of each entry, a search, a filter by mood, the entries still
// in the outbox, today's action and the weeks. Tuesday 2026-11-24 noon in Riyadh.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const NOW = '2026-11-24T09:00:00Z';
const TODAY = '2026-11-24';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  resetCalendar();
  history.replaceState(null, '', '/review?tab=journal');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  setDigits('latn');
});

afterEach(() => {
  closeDb();
  resetCalendar();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openLog(): Promise<void> {
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'المراجعة' });
}

const entriesList = async (): Promise<HTMLElement> => (await screen.findByRole('list', { name: 'إدخالات اليوميات' })) as HTMLElement;

/** The calls to the log, decoded. */
const logCalls = (s: ReturnType<typeof serveJournalTab>) => s.of('GET', '/v1/journal/log').map((c) => queryOf(c.search));

describe('the day log: a page from the server', () => {
  it('log_renders_server_page_with_seq', async () => {
    serveJournalTab({
      'GET /v1/journal/log': () =>
        json(logPage([item(137, TODAY, 'evening', { note: 'ملاحظة المساء' }), item(136, TODAY, 'morning', { note: 'ملاحظة الصباح' })])),
    });
    await openLog();
    const list = await entriesList();
    const entries = within(list).getAllByRole('article');
    expect(entries).toHaveLength(2);
    expect(entries[0]?.textContent).toContain('القيد 137');
    expect(entries[0]?.textContent).toContain('ملاحظة المساء');
    expect(entries[1]?.textContent).toContain('القيد 136');
    // the day and the Hijri of that day, beside each other
    for (const entry of entries) {
      expect(entry.textContent).toContain(fmt.day(TODAY));
      expect(entry.textContent).toContain(fmt.hijri(TODAY));
    }
  });

  it('writes the number of an entry in the digits of the setting', async () => {
    setDigits('arab');
    serveJournalTab({
      'GET /v1/settings': () => json(settings({ digits: 'arab' })),
      'GET /v1/journal/log': () => json(logPage([item(137, TODAY, 'evening', { note: 'نص' })])),
    });
    await openLog();
    const list = await entriesList();
    expect(list.textContent).toContain('القيد ١٣٧');
  });

  it('log_more_follows_next_cursor', async () => {
    const s = serveJournalTab({
      'GET /v1/journal/log': (call) => {
        const cursor = queryOf(call.search).get('cursor');
        if (cursor === null) return json(logPage([item(137, TODAY, 'evening', { note: 'أول' }), item(136, TODAY, 'morning', { note: 'ثانٍ' })], '2026-11-01:morning'));
        // the second page repeats the last entry of the first: it must not show twice
        return json(logPage([item(136, TODAY, 'morning', { note: 'ثانٍ' }), item(135, '2026-10-31', 'evening', { note: 'ثالث' })], null));
      },
    });
    await openLog();
    const list = await entriesList();
    expect(within(list).getAllByRole('article')).toHaveLength(2);
    fireEvent.click(await screen.findByRole('button', { name: 'عرض المزيد' }));
    await waitFor(() => expect(within(list).getAllByRole('article')).toHaveLength(3));
    expect(logCalls(s).map((q) => q.get('cursor'))).toEqual([null, '2026-11-01:morning']);
    expect(list.textContent?.match(/القيد 136/g)).toHaveLength(1);
    // the last page has no cursor: the button is gone
    expect(screen.queryByRole('button', { name: 'عرض المزيد' })).toBeNull();
  });

  it('does not show «عرض المزيد» when the first page is the last', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })], null)) });
    await openLog();
    await entriesList();
    expect(screen.queryByRole('button', { name: 'عرض المزيد' })).toBeNull();
  });
});

describe('the day log: search and mood filter', () => {
  const searchField = (): HTMLInputElement => screen.getByRole('searchbox', { name: 'بحث في اليوميات' }) as HTMLInputElement;
  const submit = (): void => {
    fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
  };

  it('log_search_sends_trimmed_q', async () => {
    const s = serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'سفر' })])) });
    await openLog();
    await entriesList();
    expect(searchField().maxLength).toBe(80);
    fireEvent.input(searchField(), { target: { value: '  السفر ' } });
    submit();
    await waitFor(() => expect(logCalls(s).at(-1)?.get('q')).toBe('السفر'));
    // whitespace only: nothing is sent, and the page says why
    const before = logCalls(s).length;
    fireEvent.input(searchField(), { target: { value: '   ' } });
    submit();
    expect(await screen.findByText('يلزم نص واحد على الأقل للبحث')).toBeTruthy();
    expect(logCalls(s)).toHaveLength(before);
  });

  it('says which end of the mood scale is which', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])) });
    await openLog();
    await entriesList();
    expect(screen.getByText('1 الأدنى · 5 الأعلى')).toBeTruthy();
  });

  it('log_mood_filter_repeats_param', async () => {
    const s = serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])) });
    await openLog();
    await entriesList();
    const group = screen.getByRole('group', { name: 'تصفية بالمزاج' });
    fireEvent.click(within(group).getByRole('button', { name: '1' }));
    fireEvent.click(within(group).getByRole('button', { name: '2' }));
    await waitFor(() => expect(logCalls(s).at(-1)?.getAll('mood')).toEqual(['1', '2']));
    // together with the search, as «and»
    fireEvent.input(searchField(), { target: { value: 'سفر' } });
    submit();
    await waitFor(() => {
      const last = logCalls(s).at(-1);
      expect(last?.get('q')).toBe('سفر');
      expect(last?.getAll('mood')).toEqual(['1', '2']);
    });
    // «مسح التصفية» sends neither
    fireEvent.click(screen.getByRole('button', { name: 'مسح التصفية' }));
    await waitFor(() => {
      const last = logCalls(s).at(-1);
      expect(last?.has('q')).toBe(false);
      expect(last?.has('mood')).toBe(false);
    });
    expect(searchField().value).toBe('');
  });

  it('log_no_results_differs_from_first_use', async () => {
    serveJournalTab({
      'GET /v1/journal/log': (call) => (queryOf(call.search).has('q') ? json(logPage([])) : json(logPage([item(1, TODAY, 'morning', { note: 'نص' })]))),
    });
    await openLog();
    await entriesList();
    fireEvent.input(searchField(), { target: { value: 'لا يوجد' } });
    submit();
    expect(await screen.findByText('لا نتائج مطابقة للتصفية')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'مسح التصفية' })).toBeTruthy();
    // not the first-use words, nor the way to begin
    expect(screen.queryByText('لا إدخالات بعد')).toBeNull();
    expect(screen.queryByRole('link', { name: 'بدء يومية الصباح' })).toBeNull();
  });

  it('first use: no entry at all says so and offers the first morning', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([])) });
    await openLog();
    expect(await screen.findByText('لا إدخالات بعد')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'بدء يومية الصباح' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'مسح التصفية' })).toBeNull();
  });
});

describe('the day log: entries waiting in the outbox', () => {
  it('log_offline_entry_still_shown', async () => {
    const s = serveJournalTab({
      'GET /v1/journal/log': (call) =>
        json(logPage(queryOf(call.search).has('q') ? [] : [item(136, '2026-11-23', 'evening', { note: 'من الخادم' })])),
    });
    await enqueue('journal_saved', { part: 'evening', day: TODAY, answers: { note: 'كُتب بلا اتصال' } }, new Date('2026-11-24T08:00:00Z'));
    await openLog();
    const list = await entriesList();
    // the outbox is read once the tab is open
    await waitFor(() => expect(list.textContent).toContain('كُتب بلا اتصال'));
    const articles = within(list).getAllByRole('article');
    // today's first, with the marker and no number
    expect(articles[0]?.textContent).toContain('كُتب بلا اتصال');
    expect(articles[0]?.textContent).toContain('بانتظار الإرسال');
    expect(articles[0]?.textContent).not.toContain('القيد');
    expect(articles[1]?.textContent).toContain('القيد 136');
    expect(articles[1]?.textContent).not.toContain('بانتظار الإرسال');
    // while a search is on, the server did the filtering and never saw it: it is hidden
    fireEvent.input(screen.getByRole('searchbox', { name: 'بحث في اليوميات' }), { target: { value: 'كلمة' } });
    fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
    await waitFor(() => expect(logCalls(s).at(-1)?.get('q')).toBe('كلمة'));
    await waitFor(() => expect(screen.queryByText('كُتب بلا اتصال')).toBeNull());
  });

  it('log_pending_edit_keeps_seq', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(137, '2026-11-24', 'evening', { note: 'نص قديم' })])) });
    await enqueue('journal_saved', { part: 'evening', day: '2026-11-24', answers: { note: 'نص معدّل' } }, new Date('2026-11-24T08:00:00Z'));
    await openLog();
    const list = await entriesList();
    await waitFor(() => expect(list.textContent).toContain('نص معدّل'));
    const articles = within(list).getAllByRole('article');
    expect(articles).toHaveLength(1);
    expect(articles[0]?.textContent).toContain('القيد 137');
    expect(articles[0]?.textContent).toContain('نص معدّل');
    expect(articles[0]?.textContent).not.toContain('نص قديم');
    expect(articles[0]?.textContent).toContain('بانتظار الإرسال');
  });
});

describe('the day log: today and the weeks', () => {
  const todayEntries = (parts: ('morning' | 'evening')[]) => parts.map((part, i) => item(10 + i, TODAY, part, { note: 'اليوم' }));

  it('log_today_slot_action', async () => {
    // no morning yet: the first action is the morning
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, '2026-11-23', 'evening', { note: 'أمس' })])) });
    await openLog();
    await entriesList();
    expect(screen.getByRole('link', { name: 'بدء يومية الصباح' }).getAttribute('href')).toBe('/day/morning');
    await act(async () => cleanup());

    // the morning is done and the evening is not: closing the day
    const morning = todayEntries(['morning']);
    serveJournalTab({
      'GET /v1/journal': () => json({ entries: morning.map((m) => ({ day: m.day, part: m.part, answers: m.answers, logged_at: m.logged_at })) }),
      'GET /v1/journal/log': () => json(logPage(morning)),
    });
    await openLog();
    await entriesList();
    const close = screen.getByRole('link', { name: 'إغلاق اليوم' });
    expect(close.getAttribute('href')).toBe('/day/evening');
    expect(screen.queryByRole('link', { name: 'بدء يومية الصباح' })).toBeNull();
    await act(async () => cleanup());

    // both are done: a way to look at the day, which is not the primary action
    const both = todayEntries(['evening', 'morning']);
    serveJournalTab({
      'GET /v1/journal': () => json({ entries: both.map((m) => ({ day: m.day, part: m.part, answers: m.answers, logged_at: m.logged_at })) }),
      'GET /v1/journal/log': () => json(logPage(both)),
    });
    await openLog();
    await entriesList();
    const view = screen.getByRole('link', { name: 'عرض يومية اليوم' });
    expect(view.classList.contains('btn-primary')).toBe(false);
    expect(screen.queryByRole('link', { name: 'إغلاق اليوم' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'بدء يومية الصباح' })).toBeNull();
  });

  it('says in one line what today still asks of the journal', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, '2026-11-23', 'evening', { note: 'أمس' })])) });
    await openLog();
    await entriesList();
    const slot = screen.getByRole('region', { name: 'اليوم' });
    expect(slot.textContent).toContain('يومية الصباح لم تُكتب بعد');
    expect(slot.textContent).toContain(fmt.hijri(TODAY));
  });

  it('the month card names the Hijri months of its Gregorian month', async () => {
    serveJournalTab({
      'GET /v1/journal': () => json({ entries: [{ day: TODAY, part: 'morning', answers: {}, logged_at: `${TODAY}T04:00:00Z` }] }),
      'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])),
    });
    await openLog();
    await entriesList();
    const sentence = await screen.findByText('نوفمبر 2026: يوم صباحاً، 0 مساءً، لا تسجيل للمزاج · للوعي الذاتي');
    const card = sentence.closest('.review-month') as HTMLElement;
    expect(card.textContent).toContain('هجرياً:');
    expect(card.textContent).toContain(fmt.hijri('2026-11-30').split(' ').slice(-2).join(' '));
  });

  it('log_groups_by_user_week_start', async () => {
    const entries = [item(3, '2026-11-23', 'morning', { note: 'الاثنين' }), item(2, '2026-11-22', 'morning', { note: 'الأحد' })];
    // Monday: the Sunday belongs to the week before
    setCalendar({ weekStart: 'mon' });
    serveJournalTab({
      'GET /v1/settings': () => json(settings({ week_start: 'mon' })),
      'GET /v1/journal/log': () => json(logPage(entries)),
    });
    await openLog();
    await entriesList();
    expect(screen.getAllByRole('heading', { level: 3, name: /^أسبوع/ })).toHaveLength(2);
    await act(async () => cleanup());

    // Sunday: the two days are one week
    resetCalendar();
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage(entries)) });
    await openLog();
    await entriesList();
    const weeks = screen.getAllByRole('heading', { level: 3, name: /^أسبوع/ });
    expect(weeks).toHaveLength(1);
    // the week names its days and their Hijri
    expect(weeks[0]?.textContent).toContain(fmt.dayShort('2026-11-22'));
    expect(weeks[0]?.textContent).toContain(fmt.hijri('2026-11-22'));
  });
});

describe('the day log: the states', () => {
  it('log_states: loading shows a placeholder and says it is loading', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => new Promise<Response>(() => undefined) });
    await openLog();
    const frames = await screen.findAllByRole('status');
    expect(frames.some((f) => f.textContent === 'جارٍ التحميل')).toBe(true);
  });

  it('log_states: error says so and «إعادة المحاولة» asks again', async () => {
    let fail = true;
    const s = serveJournalTab({
      'GET /v1/journal/log': () => (fail ? json({ detail: 'خطأ' }, 500) : json(logPage([item(1, TODAY, 'morning', { note: 'عاد' })]))),
    });
    await openLog();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('تعذّر التحميل');
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'إعادة المحاولة' }));
    await entriesList();
    expect(s.of('GET', '/v1/journal/log')).toHaveLength(2);
  });

  it('log_states: offline without a saved copy', async () => {
    serveJournalTab({
      'GET /v1/journal/log': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await openLog();
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
  });

  it('log_states: offline with a saved copy shows the last page with the badge', async () => {
    let offline = false;
    serveJournalTab({
      'GET /v1/journal/log': () => {
        if (offline) throw new TypeError('Failed to fetch');
        return json(logPage([item(5, TODAY, 'morning', { note: 'نسخة قديمة' })]));
      },
    });
    await openLog();
    await entriesList();
    await act(async () => cleanup());
    offline = true;
    await openLog();
    expect(await screen.findByText('نسخة محفوظة · بلا اتصال')).toBeTruthy();
    expect((await entriesList()).textContent).toContain('نسخة قديمة');
  });

  it('keeps the month cards: the entries come from the log, the cards from the half year', async () => {
    serveJournalTab({
      'GET /v1/journal': () => json({ entries: [{ day: TODAY, part: 'morning', answers: {}, logged_at: `${TODAY}T04:00:00Z` }] }),
      'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])),
    });
    await openLog();
    await entriesList();
    expect(await screen.findByText('نوفمبر 2026: يوم صباحاً، 0 مساءً، لا تسجيل للمزاج · للوعي الذاتي')).toBeTruthy();
  });
});
