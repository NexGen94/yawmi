// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { render, screen, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../src/app';
import { resetCalendar } from '../../src/lib/calendar';
import { fmt, setDigits } from '../../src/lib/format';
import { closeDb } from '../../src/sync/outbox';
import { json } from '../helpers/ai-fixtures';
import { item, logPage, queryOf, serveJournalTab, stats } from '../helpers/journal-log-fixtures';

// The writing-days indicator at the top of the journal tab (W13, A.6): «12 من 25 يوماً» for the
// Gregorian month, with the Hijri month or months it spans, and the flexible streak. Never worded as
// a loss. Tuesday 2026-11-24 noon in Riyadh (the month is 2026-11).

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  resetCalendar();
  history.replaceState(null, '', '/review?tab=journal');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-24T09:00:00Z'));
  setDigits('latn');
});

afterEach(() => {
  closeDb();
  resetCalendar();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openIndicator(): Promise<HTMLElement> {
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'المراجعة' });
  return (await screen.findByRole('region', { name: 'أيام الكتابة' })) as HTMLElement;
}

/** The name of the Umm al-Qura month of a day, as the platform writes it. */
const hijriMonthName = (iso: string): string =>
  new Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura-nu-latn', { month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

describe('the writing-days indicator', () => {
  it('stats_shows_count_month_and_hijri', async () => {
    const s = serveJournalTab({ 'GET /v1/journal/stats': () => json(stats({ month: '2026-11', days_written: 12, days_elapsed: 25, streak_current: 4 })) });
    const region = await openIndicator();
    await within(region).findByText(/12 من 25 يوماً/);
    expect(queryOf(s.of('GET', '/v1/journal/stats')[0]?.search ?? '').get('month')).toBe('2026-11');
    // the Gregorian month, and both Hijri months it spans (the 1st and the 30th are in different ones)
    expect(region.textContent).toContain('نوفمبر 2026');
    const first = hijriMonthName('2026-11-01');
    const last = hijriMonthName('2026-11-30');
    expect(first).not.toBe(last);
    expect(region.textContent).toContain(first);
    expect(region.textContent).toContain(last);
    // the Hijri year, in the same calendar as the rest of the app
    expect(region.textContent).toContain(fmt.hijri('2026-11-30').split(' ').slice(-2).join(' '));
  });

  it('writes the numbers in the digits of the setting', async () => {
    setDigits('arab');
    serveJournalTab({ 'GET /v1/journal/stats': () => json(stats()) });
    const region = await openIndicator();
    await within(region).findByText(/١٢ من ٢٥ يوماً/);
  });

  it('shows the streak and says one missed day does not break it', async () => {
    serveJournalTab({ 'GET /v1/journal/stats': () => json(stats({ streak_current: 4 })) });
    const region = await openIndicator();
    expect(await within(region).findByText(/السلسلة: 4 أيام/)).toBeTruthy();
    expect(region.textContent).toContain('يوم واحد دون كتابة لا يقطعها');
  });

  it('streak_zero_is_neutral', async () => {
    serveJournalTab({ 'GET /v1/journal/stats': () => json(stats({ streak_current: 0, days_written: 3 })) });
    const region = await openIndicator();
    await within(region).findByText(/3 من 25 يوماً/);
    for (const word of ['انقطع', 'خسر', 'فقد', 'فشل', 'تأخر']) expect(region.textContent).not.toContain(word);
    // a welcome-back line, and nothing drawn as a danger
    expect(region.textContent).toContain('أهلاً بالعودة');
    expect(region.querySelector('.state-error, [class*="danger"], [role="alert"]')).toBeNull();
  });

  it('stats_error_keeps_log', async () => {
    serveJournalTab({
      'GET /v1/journal/stats': () => json({ detail: 'خطأ' }, 500),
      'GET /v1/journal/log': () => json(logPage([item(1, '2026-11-24', 'morning', { note: 'ما زال ظاهراً' })])),
    });
    const region = await openIndicator();
    expect(await within(region).findByText(/تعذّر تحميل أيام الكتابة/)).toBeTruthy();
    // the log is still there, whatever the indicator says
    const list = await screen.findByRole('list', { name: 'إدخالات اليوميات' });
    expect(list.textContent).toContain('ما زال ظاهراً');
  });

  it('with no writing day yet, says so without a number to chase', async () => {
    serveJournalTab({ 'GET /v1/journal/stats': () => json(stats({ days_written: 0, streak_current: 0 })) });
    const region = await openIndicator();
    expect(await within(region).findByText(/0 من 25 يوماً/)).toBeTruthy();
    // nobody has been away yet: not «welcome back»
    expect(region.textContent).toContain('لا أيام كتابة هذا الشهر بعد');
    expect(region.textContent).not.toContain('أهلاً بالعودة');
  });
});
