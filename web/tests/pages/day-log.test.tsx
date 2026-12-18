// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../src/app';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { fmt, setDigits } from '../../src/lib/format';
import { reviewPoll } from '../../src/review/data';
import { clearOutbox, clearQuarantine, closeDb, enqueue, openDb } from '../../src/sync/outbox';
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
  reviewPoll.pendingMs = 2000;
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
    // the day, Gregorian alone (D-159)
    for (const entry of entries) {
      expect(entry.querySelector('.review-entry-title span')?.textContent).toBe(fmt.day(TODAY));
      expect(entry.textContent).not.toContain('هـ');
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

  it('the search of the log is its own landmark, named apart from every other search on the page (axe landmark-unique, V3-12)', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'سفر' })])) });
    await openLog();
    await entriesList();
    const landmark = screen.getByRole('search', { name: 'بحث اليوميات' });
    expect(within(landmark).getByRole('searchbox', { name: 'بحث في اليوميات' })).toBeTruthy();
    const names: string[] = [];
    screen.getAllByRole('search', {
      name: (name) => {
        names.push(name);
        return true;
      },
    });
    expect(names.length).toBeGreaterThan(1); // the header's search is on the page too: the check compares something
    expect(new Set(names).size).toBe(names.length);
  });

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
    const reason = await screen.findByText('البحث يحتاج حرفاً واحداً على الأقل');
    // announced as it appears: a screen reader is told why nothing happened
    expect(reason.getAttribute('role')).toBe('alert');
    expect(searchField().getAttribute('aria-describedby')).toBe(reason.id);
    expect(logCalls(s)).toHaveLength(before);
  });

  it('says which end of the mood scale is which', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])) });
    await openLog();
    await entriesList();
    expect(screen.getByText('1 الأدنى · 5 الأعلى')).toBeTruthy();
  });

  it('names the mood filter where it can be seen and ties the hint to its chips', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])) });
    await openLog();
    await entriesList();
    const group = screen.getByRole('group', { name: 'تصفية بالمزاج' });
    const hint = screen.getByText('1 الأدنى · 5 الأعلى');
    // read with the chips, whoever hears them
    expect(group.getAttribute('aria-describedby')).toBe(hint.id);
    expect(hint.id).not.toBe('');
    // the name is also written above the chips for a sighted reader: the only text node with these words
    const legend = screen.getByText('تصفية بالمزاج');
    expect(legend).not.toBe(group);
    expect(legend.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
  // A flush that sends the events removes them from the outbox without announcing it (`onOutboxChange`
  // fires for the quarantine and for a refusal, not for a send), so the tab also looks while something waits.
  const evening = (note: string) => ({ part: 'evening', day: TODAY, answers: { note } });

  it('log_pending_marker_clears_when_the_outbox_changes: the server row replaces the pending row, once', async () => {
    // no look by the clock here: only the outbox's own announcement can clear the marker
    reviewPoll.pendingMs = 600_000;
    let sent = false;
    serveJournalTab({
      'GET /v1/journal/log': () =>
        json(
          logPage(
            sent
              ? [item(137, TODAY, 'evening', { note: 'كُتب بلا اتصال' }), item(136, '2026-11-23', 'evening', { note: 'من الخادم' })]
              : [item(136, '2026-11-23', 'evening', { note: 'من الخادم' })],
          ),
        ),
    });
    await enqueue('journal_saved', evening('كُتب بلا اتصال'), new Date('2026-11-24T08:00:00Z'));
    await openLog();
    await waitFor(() => expect(screen.getByText('بانتظار الإرسال')).toBeTruthy());
    expect(within(await entriesList()).getAllByRole('article')[0]?.textContent).not.toContain('القيد');

    // the outbox sent it; the server now holds it with its number
    sent = true;
    await clearOutbox();
    await clearQuarantine(); // announces a change, as the shell's notice does when the quarantine empties
    // the server's own row takes its place: its number, no marker, and the words once
    await waitFor(() => {
      const articles = within(screen.getByRole('list', { name: 'إدخالات اليوميات' })).getAllByRole('article');
      expect(articles).toHaveLength(2);
      expect(articles[0]?.textContent).toContain('القيد 137');
    });
    expect(screen.queryByText('بانتظار الإرسال')).toBeNull();
    expect(screen.getAllByText('كُتب بلا اتصال')).toHaveLength(1);
  });

  it('log_pending_marker_clears_after_a_flush_that_announces_nothing: an online save opened before the send ends', async () => {
    reviewPoll.pendingMs = 20;
    try {
      let sent = false;
      serveJournalTab({
        'GET /v1/journal/log': () => json(logPage(sent ? [item(137, TODAY, 'evening', { note: 'حُفظ للتو' })] : [])),
      });
      await enqueue('journal_saved', evening('حُفظ للتو'), new Date('2026-11-24T08:00:00Z'));
      await openLog();
      await waitFor(() => expect(screen.getByText('بانتظار الإرسال')).toBeTruthy());
      // the number is not known yet, and the tab is already «ready», so only a new look can give it
      sent = true;
      await clearOutbox();
      await waitFor(() => expect(screen.queryByText('بانتظار الإرسال')).toBeNull());
      const articles = within(await entriesList()).getAllByRole('article');
      expect(articles).toHaveLength(1);
      expect(articles[0]?.textContent).toContain('القيد 137');
    } finally {
      reviewPoll.pendingMs = 2000;
    }
  });
});

describe('the day log: the keyboard', () => {
  const searchField = (): HTMLInputElement => screen.getByRole('searchbox', { name: 'بحث في اليوميات' }) as HTMLInputElement;

  it('«مسح التصفية» disappears when pressed: the focus goes to the search field, not to the page', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])) });
    await openLog();
    await entriesList();
    fireEvent.input(searchField(), { target: { value: 'سفر' } });
    fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
    const clear = await screen.findByRole('button', { name: 'مسح التصفية' });
    clear.focus();
    fireEvent.click(clear);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'مسح التصفية' })).toBeNull());
    expect(document.activeElement).toBe(searchField());
  });

  it('«عرض المزيد» stays focusable while the next page loads, and the focus lands on the first new entry', async () => {
    let release: (page: Response) => void = () => undefined;
    const s = serveJournalTab({
      'GET /v1/journal/log': (call) =>
        queryOf(call.search).has('cursor')
          ? new Promise<Response>((resolve) => (release = resolve))
          : json(logPage([item(137, TODAY, 'evening', { note: 'أول' }), item(136, TODAY, 'morning', { note: 'ثانٍ' })], '2026-11-24:morning')),
    });
    await openLog();
    await entriesList();
    const more = await screen.findByRole('button', { name: 'عرض المزيد' });
    more.focus();
    fireEvent.click(more);
    await waitFor(() => expect(s.of('GET', '/v1/journal/log')).toHaveLength(2));
    // not `disabled`: a disabled button drops the focus. It says it is busy, and a second press asks nothing.
    const busy = screen.getByRole('button', { name: 'عرض المزيد' }) as HTMLButtonElement;
    expect(busy.disabled).toBe(false);
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(document.activeElement).toBe(busy);
    fireEvent.click(busy);
    expect(s.of('GET', '/v1/journal/log')).toHaveLength(2);

    release(json(logPage([item(135, '2026-11-20', 'evening', { note: 'ثالث' })], null)));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'عرض المزيد' })).toBeNull());
    const articles = within(await entriesList()).getAllByRole('article');
    expect(articles).toHaveLength(3);
    await waitFor(() => expect(document.activeElement).toBe(articles[2]));
  });

  it('when the last page adds nothing new, the focus goes to the list', async () => {
    const s = serveJournalTab({
      'GET /v1/journal/log': (call) =>
        queryOf(call.search).has('cursor')
          ? json(logPage([item(136, TODAY, 'morning', { note: 'ثانٍ' })], null))
          : json(logPage([item(136, TODAY, 'morning', { note: 'ثانٍ' })], '2026-11-24:morning')),
    });
    await openLog();
    const list = await entriesList();
    const more = await screen.findByRole('button', { name: 'عرض المزيد' });
    more.focus();
    fireEvent.click(more);
    await waitFor(() => expect(s.of('GET', '/v1/journal/log')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'عرض المزيد' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(list));
  });
});

describe('the day log: what the page keeps on the device', () => {
  const searchField = (): HTMLInputElement => screen.getByRole('searchbox', { name: 'بحث في اليوميات' }) as HTMLInputElement;
  const cacheKeys = async (): Promise<string[]> => (await (await openDb()).getAllKeys('cache')).map(String);

  it('keeps one saved copy of the log, never one for each search or mood', async () => {
    const s = serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])) });
    await openLog();
    await entriesList();
    await waitFor(async () => expect((await cacheKeys()).filter((k) => k.startsWith('journal-log')).length).toBe(1));
    const first = (await cacheKeys()).filter((k) => k.startsWith('journal-log'));

    fireEvent.input(searchField(), { target: { value: 'سفر خاص' } });
    fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
    await waitFor(() => expect(s.of('GET', '/v1/journal/log').length).toBe(2));
    fireEvent.click(within(screen.getByRole('group', { name: 'تصفية بالمزاج' })).getByRole('button', { name: '3' }));
    await waitFor(() => expect(s.of('GET', '/v1/journal/log').length).toBe(3));
    await entriesList();
    // let any write of the saved copy finish before looking
    await new Promise((resolve) => setTimeout(resolve, 50));
    const keys = await cacheKeys();
    expect(keys.filter((k) => k.startsWith('journal-log'))).toEqual(first);
    expect(keys.join('|')).not.toContain('سفر');
  });

  it('a filtered page that cannot be read says there is no saved copy, and never shows the unfiltered one', async () => {
    let offline = false;
    serveJournalTab({
      'GET /v1/journal/log': (call) => {
        if (offline && queryOf(call.search).has('q')) throw new TypeError('Failed to fetch');
        return json(logPage([item(1, TODAY, 'morning', { note: 'كل الإدخالات' })]));
      },
    });
    await openLog();
    await entriesList();
    offline = true;
    fireEvent.input(searchField(), { target: { value: 'سفر' } });
    fireEvent.click(screen.getByRole('button', { name: 'بحث' }));
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
    expect(screen.queryByText('كل الإدخالات')).toBeNull();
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

  it('puts today first: its slot comes before the writing days and the entries', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, '2026-11-23', 'evening', { note: 'أمس' })])) });
    await openLog();
    const list = await entriesList();
    const slot = screen.getByRole('region', { name: 'اليوم' });
    const writing = screen.getByRole('heading', { name: 'أيام الكتابة' });
    const follows = (a: Node, b: Node): boolean => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(slot, writing)).toBe(true);
    expect(follows(writing, list)).toBe(true);
  });

  it('says in one line what today still asks of the journal', async () => {
    serveJournalTab({ 'GET /v1/journal/log': () => json(logPage([item(1, '2026-11-23', 'evening', { note: 'أمس' })])) });
    await openLog();
    await entriesList();
    const slot = screen.getByRole('region', { name: 'اليوم' });
    expect(slot.textContent).toContain('يومية الصباح لم تُكتب بعد');
    expect(slot.textContent).toContain(fmt.day(TODAY));
    expect(slot.textContent).not.toContain('هـ');
  });

  it('the month card names its Gregorian month and no Hijri month (D-159)', async () => {
    serveJournalTab({
      'GET /v1/journal': () => json({ entries: [{ day: TODAY, part: 'morning', answers: {}, logged_at: `${TODAY}T04:00:00Z` }] }),
      'GET /v1/journal/log': () => json(logPage([item(1, TODAY, 'morning', { note: 'نص' })])),
    });
    await openLog();
    await entriesList();
    const sentence = await screen.findByText('نوفمبر 2026: يوم صباحاً، 0 مساءً، لا تسجيل للمزاج · للوعي الذاتي');
    const card = sentence.closest('.review-month') as HTMLElement;
    expect(card.textContent).not.toContain('هجرياً');
    expect(card.textContent).not.toContain('هـ');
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
    // the week names its days, Gregorian alone
    expect(weeks[0]?.textContent).toBe(`أسبوع ${fmt.dayShort('2026-11-22')} – ${fmt.dayShort('2026-11-28')}`);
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
