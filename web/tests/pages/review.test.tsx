// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '../../src/app';
import { fmt, setDigits } from '../../src/lib/format';
import { closeDb, enqueue } from '../../src/sync/outbox';
import { card, coded, consent, consentRequired, insightOut, json, settings, stubServer, type Handler } from '../helpers/ai-fixtures';
import { goals, milestone } from '../helpers/goals-fixtures';
import { habit, type HabitLogOut, type JournalEntryOut } from '../helpers/today-fixtures';

// The review page (task 21, design 4): the week tab with its four numbers and three lists and the
// weekly insight, the journal tab with its timeline and month cards, and the mood tab with the year
// grid. Saturday 2026-11-14 noon in Riyadh; the week runs Sunday 8 to Saturday 14.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const NOW = '2026-11-14T09:00:00Z';
const WEEK_START = '2026-11-08';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  history.replaceState(null, '', '/review');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  setDigits('latn');
});

afterEach(() => {
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------- the week of the story ----------

const log = (habit_code: string, day: string, value: number | null = null, status = 'done'): HabitLogOut => ({ habit_code, day, value, status });
const DAYS = ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14'];

const ENGLISH = habit('study_minutes', 'دقائق الإنجليزية', {
  ac_ref: 'AC7.4',
  kind: 'duration',
  unit: 'min',
  period: 'week',
  target_per_period: 285,
});
const MEDITATION = habit('meditation', 'جلسة تأمّل', { ac_ref: 'AC2.7', period: 'week', target_per_period: 5 });
const WALK = habit('walk', 'المشي');
const MISSED = habit('evening_read', 'قراءة المساء');
const QUIET = habit('no_late_screen', 'بلا شاشة متأخرة', { polarity: 'abstain' });
const HABITS = [ENGLISH, MEDITATION, WALK, MISSED, QUIET];

const LOGS: HabitLogOut[] = [
  log('study_minutes', '2026-11-09', 40),
  log('study_minutes', '2026-11-10', 45),
  log('meditation', '2026-11-09'),
  log('meditation', '2026-11-10'),
  ...DAYS.map((d) => log('walk', d)),
];

const entry = (day: string, part: 'morning' | 'evening', answers: Record<string, unknown> = {}): JournalEntryOut => ({
  day,
  part,
  answers,
  logged_at: `${day}T${part === 'morning' ? '04' : '17'}:00:00Z`,
});

/** Morning journals on four days of the week and evening journals on five. */
const WEEK_JOURNAL: JournalEntryOut[] = [
  ...DAYS.slice(0, 4).map((d) => entry(d, 'morning')),
  ...DAYS.slice(1, 6).map((d) => entry(d, 'evening')),
];

const GOALS = goals({
  milestones: [
    milestone('late', 'مراجعة الميزانية', { due_date: '2026-11-08' }),
    milestone('soon', 'حجز دورة الإنجليزية', { due_date: '2026-11-20' }),
    milestone('far', 'تحديث السيرة', { due_date: '2027-03-01' }),
  ],
});

const weekly = (over: Partial<ReturnType<typeof insightOut>> = {}) =>
  insightOut({ kind: 'weekly', day: WEEK_START, lines: ['الموضوع المتكرر: ضغط العمل مساءً.', 'المساء أقل من الصباح.'], ...over });

function serve(over: Record<string, Handler> = {}) {
  return stubServer({
    'GET /v1/settings': () => json(settings()),
    'GET /v1/habits': () => json(HABITS),
    'GET /v1/habit-logs': () => json({ logs: LOGS }),
    'GET /v1/journal': () => json({ entries: WEEK_JOURNAL }),
    'GET /v1/mood': () => json({ logs: [] }),
    'GET /v1/reviews': () => json({ items: [] }),
    'GET /v1/goals': () => json(GOALS),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
    'POST /v1/insights/weekly': () => json(weekly()),
    ...over,
  });
}

async function openReview(url = '/review'): Promise<void> {
  history.replaceState(null, '', url);
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'المراجعة' });
}

async function openWeek(): Promise<HTMLElement> {
  await openReview();
  return (await screen.findByRole('list', { name: 'أرقام الأسبوع' })) as HTMLElement;
}

const press = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }));
};

describe('the weekly review offline (Task 24)', () => {
  it('has the generate button off with «يحتاج اتصالاً», and no second retry button', async () => {
    serve({});
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      await openWeek();
      const generate = screen.getByRole('button', { name: /^(توليد مراجعة الأسبوع|إعادة التوليد)$/ });
      expect(generate.hasAttribute('disabled')).toBe(true);
      expect(within(generate.closest('.review-actions') as HTMLElement).getByText('يحتاج اتصالاً')).toBeTruthy();
    } finally {
      online.mockRestore();
    }
  });
});

describe('the review page: the tabs', () => {
  it('has the three tabs, the week first, and writes the chosen tab in ?tab=', async () => {
    serve();
    await openReview();
    const tabs = screen.getByRole('radiogroup', { name: 'القسم' });
    expect(within(tabs).getAllByRole('radio').map((r) => r.textContent)).toEqual(['الأسبوع', 'اليوميات', 'المزاج']);
    expect(within(tabs).getByRole('radio', { name: 'الأسبوع' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(tabs).getByRole('radio', { name: 'اليوميات' }));
    await waitFor(() => expect(location.search).toBe('?tab=journal'));
    expect(within(tabs).getByRole('radio', { name: 'اليوميات' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(tabs).getByRole('radio', { name: 'المزاج' }));
    await waitFor(() => expect(location.search).toBe('?tab=mood'));
  });

  it('opens on the tab the address names, and on the week for a name it does not know', async () => {
    serve();
    await openReview('/review?tab=mood');
    expect(screen.getByRole('radio', { name: 'المزاج' }).getAttribute('aria-checked')).toBe('true');
    await waitFor(() => expect(location.pathname).toBe('/review'));
  });

  it('an unknown tab is the week', async () => {
    serve();
    await openReview('/review?tab=nothing');
    expect(screen.getByRole('radio', { name: 'الأسبوع' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('the week tab: four numbers and three lists', () => {
  it('shows the morning and evening journals, the meditation and the English of the week', async () => {
    serve();
    const figures = await openWeek();
    const items = within(figures).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    const text = items.map((li) => li.textContent ?? '');
    expect(text[0]).toContain('يومية الصباح');
    expect(text[0]).toContain('4');
    expect(text[0]).toContain('من 7');
    expect(text[1]).toContain('يومية المساء');
    expect(text[1]).toContain('5');
    expect(text[2]).toContain('التأمل والتصور');
    expect(text[2]).toContain('2');
    expect(text[2]).toContain('من 5');
    expect(text[3]).toContain('الإنجليزية');
    expect(text[3]).toContain('85');
    expect(text[3]).toContain('من 285');
    // the code of the criterion is the plan's, not a label: it is data on the tile, not text (Task 24)
    expect(text[3]).not.toContain('AC7.4');
  });

  it('a criterion no habit carries is not drawn', async () => {
    serve({ 'GET /v1/habits': () => json([WALK, ENGLISH]) });
    const figures = await openWeek();
    const labels = within(figures).getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(labels).toHaveLength(3);
    expect(labels.join(' ')).not.toContain('التأمل والتصور');
  });

  it('says the days kept of the daily habits, the abstain habit included', async () => {
    serve();
    await openWeek();
    // walk 7 of 7, the abstain habit 7 of 7, and the habit nobody logged 0 of 7
    expect(screen.getByText('أيام العادات اليومية: 14 من 21')).toBeTruthy();
  });

  it('has the three lists «تمّ» and «معطَّل» and «التالي»', async () => {
    serve();
    await openWeek();
    const done = screen.getByRole('list', { name: 'تمّ' });
    expect(within(done).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['المشي']);
    const blocked = screen.getByRole('list', { name: 'معطَّل' });
    // the two weekly habits are behind their pace on the last day of the week, then the late day habit,
    // then the milestone past its day
    expect(within(blocked).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'دقائق الإنجليزية',
      'جلسة تأمّل',
      'قراءة المساء',
      'مراجعة الميزانية',
    ]);
    const next = screen.getByRole('list', { name: 'التالي' });
    expect(within(next).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['حجز دورة الإنجليزية']);
  });

  it('a list without items says «لا شيء»', async () => {
    serve({ 'GET /v1/goals': () => json(goals({ milestones: [] })), 'GET /v1/habit-logs': () => json({ logs: [] }) });
    await openWeek();
    const next = screen.getByRole('list', { name: 'التالي' });
    expect(next.textContent).toContain('لا شيء');
  });

  it('names the week by its first and last day', async () => {
    serve();
    await openWeek();
    expect(screen.getByText('من 8 نوفمبر إلى 14 نوفمبر')).toBeTruthy();
  });

  it('reads the journal of the week, the habits and their logs, and the goals', async () => {
    const s = serve();
    await openWeek();
    const journal = s.of('GET', '/v1/journal')[0];
    expect(journal?.search).toContain('from=2026-11-08');
    expect(journal?.search).toContain('to=2026-11-14');
    const logs = s.of('GET', '/v1/habit-logs')[0];
    expect(logs?.search).toContain('to=2026-11-14');
    expect(s.of('GET', '/v1/goals')).toHaveLength(1);
  });

  it('a journal waiting in the outbox counts before it is sent', async () => {
    serve({ 'GET /v1/journal': () => json({ entries: WEEK_JOURNAL.slice(1) }) });
    await enqueue('journal_saved', { part: 'morning', day: '2026-11-08', answers: {} }, new Date('2026-11-08T05:00:00Z'));
    const figures = await openWeek();
    await waitFor(() => expect(within(figures).getAllByRole('listitem')[0]?.textContent).toContain('4'));
  });

  it('uses the digits of the setting', async () => {
    setDigits('arab');
    serve({ 'GET /v1/settings': () => json(settings({ digits: 'arab' })) });
    const figures = await openWeek();
    expect(within(figures).getAllByRole('listitem')[3]?.textContent).toContain('٢٨٥');
  });
});

// V3-09 criterion 3 (plan 3.12): «أرقام الأسبوع الأربعة»: the habits in %, the focus in hours, the mood out of 5 and the
// minutes of breathing and meditation, this week up to today (2026-11-14). Each figure fails alone, to a dash.
describe('the week tab: the four figures of the plan', () => {
  const focus = (minutes: number) => ({
    id: `f-${minutes}`, day: '2026-11-14', started_at: '2026-11-14T08:00:00Z', ended_at: '2026-11-14T09:30:00Z',
    actual_minutes: minutes, planned_minutes: 90, focus_rating: null, goal_ref: null, habit_code: null, next_step: null,
  });
  const breath = { id: 'b-1', kind: 'meditation', pattern: 'silent', completed: true, duration_seconds: 600, day: '2026-11-14',
    started_at: '2026-11-14T10:00:00Z', ended_at: '2026-11-14T10:10:00Z', feeling: null, breaths_per_min: null };

  it('shows the habits, the focus hours, the mood and the mindful minutes of the week', async () => {
    serve({
      'GET /v1/focus/sessions': () => json({ items: [focus(90)], next_cursor: null }),
      'GET /v1/breath/sessions': () => json({ items: [breath], next_cursor: null }),
      'GET /v1/mood': () => json({ logs: [{ day: '2026-11-14', score: 4, feelings: [], activities: [] }] }),
    });
    await openWeek();
    const card = await screen.findByRole('region', { name: 'أرقام الأسبوع الأربعة' });
    // the label and the figure of this week (the week before is a line of its own, below)
    const text = (): string[] =>
      within(card)
        .getAllByRole('listitem')
        .map((li) => `${li.querySelector('.review-figure-label')?.textContent ?? ''} ${li.querySelector('.review-figure-num')?.textContent ?? ''}`.trim());
    await waitFor(() => expect(text()[1]).toBe('التركيز 1.5 ساعة'));
    expect(text()[0]).toMatch(/^العادات \d+(٪|%)$/);
    await waitFor(() => expect(text()[2]).toBe('المزاج 4 من 5'));
    await waitFor(() => expect(text()[3]).toBe('التنفّس والتأمل 10 دقائق'));
  });

  it('each figure says the week before, read for its own seven days (2026-11-01 to 2026-11-07)', async () => {
    const before = (search: string): boolean => search.includes('from=2026-11-01');
    serve({
      'GET /v1/focus/sessions': (c) => json({ items: [focus(before(c.search) ? 120 : 90)], next_cursor: null }),
      'GET /v1/breath/sessions': (c) => json({ items: [{ ...breath, duration_seconds: before(c.search) ? 300 : 600 }], next_cursor: null }),
      'GET /v1/mood': (c) => json({ logs: [{ day: before(c.search) ? '2026-11-05' : '2026-11-14', score: before(c.search) ? 3 : 4, feelings: [], activities: [] }] }),
    });
    await openWeek();
    const card = await screen.findByRole('region', { name: 'أرقام الأسبوع الأربعة' });
    const prev = (i: number): string => within(card).getAllByRole('listitem')[i]?.querySelector('.review-figure-prev')?.textContent ?? '';
    await waitFor(() => expect(prev(1)).toBe('الأسبوع السابق: 2 ساعة'));
    await waitFor(() => expect(prev(2)).toBe('الأسبوع السابق: 3 من 5'));
    await waitFor(() => expect(prev(3)).toBe('الأسبوع السابق: 5 دقائق'));
  });

  it('mid-week, the week before is read for the same days only (Sunday to Wednesday against Sunday to Wednesday)', async () => {
    vi.setSystemTime(new Date('2026-11-11T09:00:00Z')); // Wednesday, noon in Riyadh
    const reads: string[] = [];
    const keep = (path: string) => (c: { search: string }) => {
      reads.push(`${path}?${c.search.replace(/^\?/, '')}`);
      return path === '/v1/mood' ? json({ logs: [] }) : json({ items: [], next_cursor: null });
    };
    serve({
      'GET /v1/focus/sessions': keep('/v1/focus/sessions'),
      'GET /v1/breath/sessions': keep('/v1/breath/sessions'),
      'GET /v1/mood': keep('/v1/mood'),
    });
    await openWeek();
    await screen.findByRole('region', { name: 'أرقام الأسبوع الأربعة' });
    const before = (path: string): string[] =>
      reads.filter((r) => r.startsWith(path) && r.includes('from=2026-11-01')).map((r) => new URLSearchParams(r.split('?')[1]).get('to') ?? '');
    await waitFor(() => expect(before('/v1/focus/sessions')).toContain('2026-11-04'));
    await waitFor(() => expect(before('/v1/mood')).toContain('2026-11-04'));
    await waitFor(() => expect(before('/v1/breath/sessions')).toContain('2026-11-04'));
    for (const path of ['/v1/focus/sessions', '/v1/mood', '/v1/breath/sessions']) expect(before(path)).not.toContain('2026-11-07');
  });

  it('a figure whose read fails is a dash, and the others stay', async () => {
    serve({
      'GET /v1/focus/sessions': () => json({ detail: 'خطأ' }, 500),
      'GET /v1/breath/sessions': () => json({ items: [breath], next_cursor: null }),
    });
    await openWeek();
    const card = await screen.findByRole('region', { name: 'أرقام الأسبوع الأربعة' });
    await waitFor(() => expect(within(card).getAllByRole('listitem')[1]?.textContent).toContain('—'));
    await waitFor(() => expect(within(card).getAllByRole('listitem')[3]?.textContent).toContain('10'));
  });
});

// V3-09 criterion 3 (plan 3.12): «وتيرة الدورة»: the milestones of the cycle done against those due by today, and the
// days of the cycle gone. Today 2026-11-14 is day 15 of 57 of cycle 1; one milestone was due (2026-11-08), none done.
describe('the week tab: the pace of the cycle', () => {
  it('says the milestones done of those due, the days gone, and that it is behind by one', async () => {
    serve();
    await openWeek();
    const card = await screen.findByRole('region', { name: 'وتيرة الدورة' });
    expect(card.textContent).toContain('المنجز: 0 من 1 محطة مستحقة حتى اليوم، من 3 في الدورة 1');
    expect(card.textContent).toContain('مضى من الدورة 15 من 57 يوماً');
    expect(card.textContent).toContain('التأخر عن الوتيرة: محطة واحدة');
  });

  it('two behind is said as a count of milestones, with the noun of the state', async () => {
    serve({
      'GET /v1/goals': () =>
        json(goals({ milestones: [milestone('a', 'مراجعة الميزانية', { due_date: '2026-11-08' }), milestone('b', 'خطة الادخار', { due_date: '2026-11-10' })] })),
    });
    await openWeek();
    const card = await screen.findByRole('region', { name: 'وتيرة الدورة' });
    expect(card.textContent).toContain('التأخر عن الوتيرة: محطتان');
  });

  it('on pace when every milestone due is done', async () => {
    serve({ 'GET /v1/goals': () => json(goals({ milestones: [milestone('late', 'مراجعة الميزانية', { due_date: '2026-11-08', done: true })] })) });
    await openWeek();
    const card = await screen.findByRole('region', { name: 'وتيرة الدورة' });
    expect(card.textContent).toContain('على الوتيرة');
    expect(card.textContent).not.toContain('التأخر');
    expect(card.textContent).not.toContain('متأخر');
  });
});

describe('the week tab: the weekly insight', () => {
  it('has one prominent button, «توليد مراجعة الأسبوع»', async () => {
    serve();
    await openWeek();
    const button = screen.getByRole('button', { name: 'توليد مراجعة الأسبوع' });
    expect(button.className).toContain('btn-primary');
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('nothing goes to the provider by visiting the page', async () => {
    const s = serve();
    await openWeek();
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(0);
  });

  it('the button asks once, with the day, and shows the two lines, the cards and the days', async () => {
    const s = serve({
      'POST /v1/insights/weekly': () =>
        json(weekly({ cards: [card('journal:2026-11-09:evening', { label: 'يومية المساء', value: null, text: 'ضغط العمل' }), card('habit:read')], source_ids: ['journal:2026-11-09:evening', 'habit:read'], days: ['2026-11-09', '2026-11-10'] })),
    });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    expect(await screen.findByText('الموضوع المتكرر: ضغط العمل مساءً.')).toBeTruthy();
    expect(screen.getByText('المساء أقل من الصباح.')).toBeTruthy();
    expect(screen.getByText(/^من أيام:/).textContent).toMatch(/9 نوفمبر.*10 نوفمبر/);
    const cards = screen.getByRole('list', { name: 'مصادر الجواب' });
    expect(within(cards).getAllByRole('listitem')).toHaveLength(2);
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(1);
    expect(s.of('POST', '/v1/insights/weekly')[0]?.body).toEqual({ day: '2026-11-14', regenerate: false });
    expect(screen.getByText('تقدير')).toBeTruthy();
  });

  it('a missing consent asks for it, and after «موافقة» the question goes out again once', async () => {
    let allowed = false;
    const s = serve({
      'POST /v1/insights/weekly': () => (allowed ? json(weekly()) : consentRequired()),
      'GET /v1/ai/consent': () => json(consent()),
      'PUT /v1/ai/consent': () => {
        allowed = true;
        return json(consent({ granted: true }));
      },
    });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    const dialog = await screen.findByRole('dialog', { name: /الموافقة/ });
    await waitFor(() => expect((within(dialog).getByRole('button', { name: 'موافقة' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(dialog).getByRole('button', { name: 'موافقة' }));
    expect(await screen.findByText('الموضوع المتكرر: ضغط العمل مساءً.')).toBeTruthy();
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(2);
  });

  it('«ليس الآن» leaves the card paused, with the way to turn it on', async () => {
    serve({ 'POST /v1/insights/weekly': () => consentRequired(), 'GET /v1/ai/consent': () => json(consent()) });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    const dialog = await screen.findByRole('dialog', { name: /الموافقة/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ليس الآن' }));
    expect(await screen.findByText('الذكاء الاصطناعي متوقف حتى الموافقة')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'تفعيل الذكاء الاصطناعي' })).toBeTruthy();
  });

  it('a fixed line (out of scope, no data) is a plain reply, not an error', async () => {
    const line = 'لا بيانات كافية.';
    serve({ 'POST /v1/insights/weekly': () => json(weekly({ lines: [line], source_ids: [], cards: [], days: [] })) });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the words of the server when the provider fails, and the way to try again', async () => {
    const s = serve({ 'POST /v1/insights/weekly': () => coded(502, 'تعذّر الحصول على رد صالح', 'provider_error') });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('تعذّر الحصول على رد صالح');
    press('إعادة المحاولة');
    await waitFor(() => expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(2));
  });

  it('a 429 of the AI meter shows the exact text of the server, with no «إعادة المحاولة»', async () => {
    const text = 'بلغ استخدام الذكاء اليوم حدّه: 3 من 3. يتجدّد الرصيد عند منتصف الليل بالتوقيت المحلي. وتبقى الكتابة والعادات والأهداف وملخص اليوم عند إغلاقه متاحةً كالمعتاد.';
    const s = serve({ 'POST /v1/insights/weekly': () => coded(429, text, 'ai_quota_exceeded') });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    expect((await screen.findByRole('alert')).textContent).toContain(text);
    expect(screen.queryByRole('button', { name: 'إعادة المحاولة' })).toBeNull();
    expect(screen.getByRole('button', { name: /^(توليد مراجعة الأسبوع|إعادة التوليد)$/ })).toBeTruthy();
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(1);
  });

  it('a reply that breaks the limits is not shown: «تعذّر التحليل اليوم»', async () => {
    serve({ 'POST /v1/insights/weekly': () => json(weekly({ lines: ['أ', 'ب', 'ج'] })) });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    expect(await screen.findByText('تعذّر التحليل اليوم')).toBeTruthy();
    expect(screen.queryByText('ب')).toBeNull();
  });

  it('without a connection nothing is sent and the page says «يحتاج اتصالاً»', async () => {
    const s = serve();
    await openWeek();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    press('توليد مراجعة الأسبوع');
    expect(await screen.findByText('يحتاج اتصالاً')).toBeTruthy();
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(0);
  });

  it('the stored review of this week shows without asking, and is not among the earlier ones', async () => {
    const s = serve({ 'GET /v1/reviews': () => json({ items: [weekly({ lines: ['من هذا الأسبوع.'], cards: [], source_ids: [], days: [] }), weekly({ day: '2026-11-01', id: '00000000-0000-7000-8000-000000000021', lines: ['من الأسبوع الماضي.'] })] }) });
    await openWeek();
    expect(await screen.findByText('من هذا الأسبوع.')).toBeTruthy();
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(0);
    const earlier = screen.getByRole('region', { name: 'المراجعات السابقة' });
    expect(within(earlier).queryByText('من هذا الأسبوع.')).toBeNull();
    expect(within(earlier).getByText('من الأسبوع الماضي.')).toBeTruthy();
  });
});

describe('the week tab: asking again (fix round 1, M-4)', () => {
  it('after a reply the button is «إعادة التوليد», and it sends regenerate', async () => {
    const s = serve();
    await openWeek();
    press('توليد مراجعة الأسبوع');
    await screen.findByText('الموضوع المتكرر: ضغط العمل مساءً.');
    expect(screen.queryByRole('button', { name: 'توليد مراجعة الأسبوع' })).toBeNull();
    expect(s.of('POST', '/v1/insights/weekly')[0]?.body).toEqual({ day: '2026-11-14', regenerate: false });
    press('إعادة التوليد');
    await waitFor(() => expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(2));
    expect(s.of('POST', '/v1/insights/weekly')[1]?.body).toEqual({ day: '2026-11-14', regenerate: true });
    // still one prominent button
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(1);
  });

  it('a review already stored for the week has «إعادة التوليد» from the start, and no call is made by showing it', async () => {
    const s = serve({ 'GET /v1/reviews': () => json({ items: [weekly({ cards: [], source_ids: [], days: [] })] }) });
    await openWeek();
    await screen.findByText('الموضوع المتكرر: ضغط العمل مساءً.');
    expect(screen.queryByRole('button', { name: 'توليد مراجعة الأسبوع' })).toBeNull();
    expect(screen.getByRole('button', { name: 'إعادة التوليد' })).toBeTruthy();
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(0);
  });

  it('a double click while the answer is awaited sends one request', async () => {
    let release: (r: Response) => void = () => undefined;
    const s = serve({ 'POST /v1/insights/weekly': () => new Promise<Response>((resolve) => (release = resolve)) });
    await openWeek();
    const button = screen.getByRole('button', { name: 'توليد مراجعة الأسبوع' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(1));
    release(json(weekly()));
    await screen.findByText('الموضوع المتكرر: ضغط العمل مساءً.');
    expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(1);
  });

  it('the retry after a failure sends what the failed press sent', async () => {
    const s = serve({ 'POST /v1/insights/weekly': () => coded(502, 'تعذّر الحصول على رد صالح', 'provider_error') });
    await openWeek();
    press('توليد مراجعة الأسبوع');
    await screen.findByRole('alert');
    press('إعادة المحاولة');
    await waitFor(() => expect(s.of('POST', '/v1/insights/weekly')).toHaveLength(2));
    expect(s.of('POST', '/v1/insights/weekly').map((c) => c.body)).toEqual([
      { day: '2026-11-14', regenerate: false },
      { day: '2026-11-14', regenerate: false },
    ]);
  });
});

describe('the week tab: a stored review is shown as it was stored (fix round 1, M-3)', () => {
  const ONE_LINE = settings({ ai_lines: 1 });
  const TWO = ['السطر الأول من مراجعة قديمة.', 'السطر الثاني منها.'];

  it('a two-line review of a past week still shows both lines when ai_lines is 1 now', async () => {
    serve({
      'GET /v1/settings': () => json(ONE_LINE),
      'GET /v1/reviews': () => json({ items: [weekly({ day: '2026-11-01', id: '00000000-0000-7000-8000-000000000031', lines: TWO })] }),
    });
    await openWeek();
    const section = await screen.findByRole('region', { name: 'المراجعات السابقة' });
    await waitFor(() => expect(within(section).getByText(TWO[0] as string)).toBeTruthy());
    expect(within(section).getByText(TWO[1] as string)).toBeTruthy();
    expect(within(section).queryByText('تعذّر التحليل اليوم')).toBeNull();
  });

  it('so does the stored review of this week', async () => {
    serve({
      'GET /v1/settings': () => json(ONE_LINE),
      'GET /v1/reviews': () => json({ items: [weekly({ lines: TWO, cards: [], source_ids: [], days: [] })] }),
    });
    await openWeek();
    expect(await screen.findByText(TWO[1] as string)).toBeTruthy();
    expect(screen.queryByText('تعذّر التحليل اليوم')).toBeNull();
  });

  it('the other guards still hold for a stored row: a line with a new line in it is not shown', async () => {
    serve({
      'GET /v1/reviews': () => json({ items: [weekly({ day: '2026-11-01', id: '00000000-0000-7000-8000-000000000032', lines: ['سطر\nمكسور'] })] }),
    });
    await openWeek();
    const section = await screen.findByRole('region', { name: 'المراجعات السابقة' });
    await waitFor(() => expect(within(section).getByText('تعذّر التحليل اليوم')).toBeTruthy());
  });

  it('a new reply is still held to the lines asked for now: two lines with ai_lines 1 is not shown', async () => {
    const s = serve({ 'GET /v1/settings': () => json(ONE_LINE) });
    await openWeek();
    await waitFor(() => expect(s.of('GET', '/v1/settings')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    press('توليد مراجعة الأسبوع');
    expect(await screen.findByText('تعذّر التحليل اليوم')).toBeTruthy();
  });
});

describe('the week tab: the earlier reviews', () => {
  const OLD = [
    weekly({ day: '2026-11-01', id: '00000000-0000-7000-8000-000000000021', lines: ['أسبوع تشرين الأول: ثبات الصباح.'] }),
    weekly({ day: '2026-10-25', id: '00000000-0000-7000-8000-000000000022', lines: ['أسبوع أبعد: فتور المساء.'], cards: [], days: [] }),
  ];

  it('come from GET /v1/reviews?kind=weekly, newest first, each under its week', async () => {
    const s = serve({ 'GET /v1/reviews': () => json({ items: OLD }) });
    await openWeek();
    const section = await screen.findByRole('region', { name: 'المراجعات السابقة' });
    expect(s.of('GET', '/v1/reviews')[0]?.search).toContain('kind=weekly');
    const items = Array.from(section.querySelectorAll('.review-previous > li'));
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('أسبوع 1 نوفمبر');
    expect(items[0]?.textContent).toContain('أسبوع تشرين الأول: ثبات الصباح.');
    expect(items[1]?.textContent).toContain('أسبوع 25 أكتوبر');
  });

  it('a row stored without its cards shows its words and no card', async () => {
    serve({ 'GET /v1/reviews': () => json({ items: [{ ...OLD[1], cards: undefined, days: undefined }] }) });
    await openWeek();
    const section = await screen.findByRole('region', { name: 'المراجعات السابقة' });
    expect(within(section).getByText('أسبوع أبعد: فتور المساء.')).toBeTruthy();
    expect(within(section).queryByRole('list', { name: 'مصادر الجواب' })).toBeNull();
  });

  it('with none, says so', async () => {
    serve();
    await openWeek();
    const section = await screen.findByRole('region', { name: 'المراجعات السابقة' });
    expect(section.textContent).toContain('لا مراجعات سابقة');
  });
});

describe('the week tab: the four states', () => {
  it('loading: placeholders and aria-busy, nothing else', async () => {
    stubServer({});
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    history.replaceState(null, '', '/review');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'المراجعة' });
    await waitFor(() => expect(document.querySelector('.state-frame[aria-busy="true"]')).not.toBeNull());
    expect(screen.queryByRole('button', { name: 'توليد مراجعة الأسبوع' })).toBeNull();
  });

  it('empty: no habit and no journal says what is missing and where to add', async () => {
    serve({
      'GET /v1/habits': () => json([]),
      'GET /v1/journal': () => json({ entries: [] }),
      'GET /v1/habit-logs': () => json({ logs: [] }),
      'GET /v1/focus/sessions': () => json({ items: [], next_cursor: null }),
      'GET /v1/breath/sessions': () => json({ items: [], next_cursor: null }),
    });
    await openReview();
    expect(await screen.findByText('لا عادات ولا يوميات هذا الأسبوع بعد')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'عادة جديدة' }).getAttribute('href')).toBe('/habits/new');
    // the four figures stay, at zero where they count (plan 3.12): a week with nothing yet is still a week
    const card = await screen.findByRole('region', { name: 'أرقام الأسبوع الأربعة' });
    const num = (i: number): string => within(card).getAllByRole('listitem')[i]?.querySelector('.review-figure-num')?.textContent ?? '';
    await waitFor(() => expect(num(1)).toBe('0 ساعة'));
    await waitFor(() => expect(num(3)).toMatch(/^0 /));
  });

  it('error: «تعذّر التحميل» with «إعادة المحاولة», and no raw code', async () => {
    serve({ 'GET /v1/habits': () => json({ detail: 'خطأ' }, 500) });
    await openReview();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('تعذّر التحميل');
    expect(alert.textContent).not.toMatch(/500|HttpError/);
    serve();
    press('إعادة المحاولة');
    expect(await screen.findByRole('list', { name: 'أرقام الأسبوع' })).toBeTruthy();
  });

  it('offline without a copy: «لا نسخة محفوظة بعد»', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    await openReview();
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
  });

  it('offline with a copy: the last copy with the badge «نسخة محفوظة · بلا اتصال»', async () => {
    serve();
    await openWeek();
    await waitFor(async () => {
      const { readCache } = await import('../../src/data/cache');
      expect(await readCache('review-week:sun:2026-11-14')).toBeDefined();
    });
    await act(async () => cleanup());
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    await openReview();
    expect(await screen.findByText('نسخة محفوظة · بلا اتصال')).toBeTruthy();
    const figures = await screen.findByRole('list', { name: 'أرقام الأسبوع' });
    expect(within(figures).getAllByRole('listitem')).toHaveLength(4);
  });
});

// ---------- the journal tab ----------

const FEELING_MOOD = { day: '2026-11-09', score: 4, feelings: ['calm', 'focused'], activities: [] };

/** Morning journals on nine days of November and evening journals on seven, the mood on nine days
 *  (average 3.9), and one October morning. */
function novemberJournal(): JournalEntryOut[] {
  const day = (n: number): string => `2026-11-0${n}`;
  return [
    entry('2026-10-31', 'morning', { note: 'آخر أكتوبر' }),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => entry(day(n), 'morning', n === 9 ? { priorities: [{ title: 'أولوية الصباح' }], note: 'ملاحظة الصباح' } : {})),
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => entry(day(n), 'evening', n === 7 ? { win: 'إنجاز المساء', learned: 'تعلّمت الصبر' } : {})),
  ];
}
const novemberMood = [4, 4, 4, 4, 4, 4, 3, 4, 4].map((score, i) => ({
  day: `2026-11-0${i + 1}`,
  score,
  feelings: i === 6 ? ['calm', 'focused'] : [],
  activities: [],
}));

describe('the week tab: the plan cannot be read (R-handover m-8)', () => {
  it('says the milestone lines are missing and offers a retry that reads the plan again', async () => {
    let fail = true;
    serve({ 'GET /v1/goals': () => (fail ? json({ detail: 'خطأ' }, 500) : json(GOALS)) });
    await openWeek();
    expect(await screen.findByText('تعذّرت قراءة الخطة، فلا محطات في القوائم الثلاث.')).toBeTruthy();
    fail = false;
    press('قراءة الخطة ثانية');
    await waitFor(() => expect(screen.queryByText('تعذّرت قراءة الخطة، فلا محطات في القوائم الثلاث.')).toBeNull());
  });
});

/** The log the server gives for entries: newest first (the evening before the morning), each numbered
 *  from the oldest, with the mood of its day (W13: the entries of the journal tab come from `/v1/journal/log`). */
function logItems(entries: JournalEntryOut[], moods: typeof novemberMood = novemberMood) {
  const order = (a: JournalEntryOut, b: JournalEntryOut): number =>
    a.day === b.day ? (a.part === b.part ? 0 : a.part === 'morning' ? -1 : 1) : a.day < b.day ? -1 : 1;
  const oldest = [...entries].sort(order);
  return oldest
    .map((e, i) => {
      const mood = moods.find((m) => m.day === e.day);
      return {
        seq: i + 1,
        day: e.day,
        part: e.part,
        answers: e.answers,
        logged_at: e.logged_at,
        mood: mood === undefined ? null : { score: mood.score, feelings: mood.feelings },
      };
    })
    .reverse();
}

describe('the journal tab', () => {
  const serveJournal = (over: Record<string, Handler> = {}, moods: typeof novemberMood = novemberMood) =>
    serve({
      'GET /v1/journal': () => json({ entries: novemberJournal() }),
      'GET /v1/mood': () => json({ logs: moods }),
      'GET /v1/journal/log': () => json({ items: logItems(novemberJournal(), moods).slice(0, 20), next_cursor: null }),
      'GET /v1/journal/stats': () => json({ month: '2026-11', month_days: 30, days_elapsed: 14, days_written: 9, streak_current: 9, written_days: [] }),
      ...over,
    });

  it('lists the entries newest first, the evening before the morning of the same day', async () => {
    serveJournal();
    await openReview('/review?tab=journal');
    const list = await screen.findByRole('list', { name: 'إدخالات اليوميات' });
    const headings = within(list)
      .getAllByRole('heading', { level: 4 })
      .map((h) => h.textContent ?? '');
    expect(headings[0]).toContain('الاثنين، 9 نوفمبر 2026');
    expect(headings[0]).toContain('الصباح');
    expect(headings[1]).toContain('الأحد، 8 نوفمبر 2026');
    // 7 November has both parts: the evening first
    const seventh = headings.filter((h) => h.includes('7 نوفمبر'));
    expect(seventh.map((h) => (h.includes('المساء') ? 'evening' : 'morning'))).toEqual(['evening', 'morning']);
    // the log is a page of twenty: the oldest of them
    expect(headings).toHaveLength(17);
    expect(headings[headings.length - 1]).toContain('31 أكتوبر');
  });

  it('the entries come under a heading of their own, then a week, so the headings go from 1 to 2 to 3 to 4', async () => {
    serveJournal();
    await openReview('/review?tab=journal');
    const list = await screen.findByRole('list', { name: 'إدخالات اليوميات' });
    expect(screen.getByRole('heading', { level: 2, name: 'الإدخالات' })).toBeTruthy();
    expect(within(list).getAllByRole('heading', { level: 3 }).length).toBeGreaterThan(0);
    expect(within(list).getAllByRole('heading', { level: 4 }).length).toBeGreaterThan(0);
  });

  it('reads from the first day of the month that holds the start of the window, so the oldest month card is whole (I-1)', async () => {
    // today is 2026-11-14: the window starts on 2026-05-19, and the card of May needs all of May
    const entries = [
      entry('2026-05-10', 'morning'),
      entry('2026-05-10', 'evening'),
      entry('2026-05-25', 'morning'),
      entry('2026-05-25', 'evening'),
    ];
    const moods = [
      { day: '2026-05-10', score: 3, feelings: [], activities: [] },
      { day: '2026-05-25', score: 4, feelings: [], activities: [] },
    ];
    const between = (search: string) => {
      const q = new URLSearchParams(search);
      return (day: string): boolean => day >= (q.get('from') ?? '') && day <= (q.get('to') ?? '');
    };
    const s = serveJournal({
      'GET /v1/journal': (call) => json({ entries: entries.filter((e) => between(call.search)(e.day)) }),
      'GET /v1/mood': (call) => json({ logs: moods.filter((m) => between(call.search)(m.day)) }),
    });
    await openReview('/review?tab=journal');
    expect(await screen.findByText('مايو 2026: يومان صباحاً، يومان مساءً، متوسط المزاج 3.5 · للوعي الذاتي')).toBeTruthy();
    expect(s.of('GET', '/v1/journal')[0]?.search).toContain('from=2026-05-01');
    expect(s.of('GET', '/v1/mood')[0]?.search).toContain('from=2026-05-01');
    expect(s.of('GET', '/v1/habit-logs')[0]?.search).toContain('from=2026-05-01');
  });

  it('the month card has a line of commitment: the habit days kept, as a percent', async () => {
    const walk = habit('walk', 'المشي');
    const logs = DAYS.slice(0, 7).map((d) => log('walk', d));
    serveJournal({ 'GET /v1/habits': () => json([walk]), 'GET /v1/habit-logs': () => json({ logs }) });
    await openReview('/review?tab=journal');
    // 1 to 14 November are due (the habit started on 31 October): 7 kept
    expect(await screen.findByText(`الالتزام بالعادات اليومية: ${fmt.ltr('50%')} (7 من 14)`)).toBeTruthy();
    // October holds one due day (the 31st), not kept
    expect(screen.getByText(`الالتزام بالعادات اليومية: ${fmt.ltr('0%')} (0 من 1)`)).toBeTruthy();
  });

  it('a month without a daily habit day has no commitment line', async () => {
    serveJournal({ 'GET /v1/habits': () => json([]), 'GET /v1/habit-logs': () => json({ logs: [] }) });
    await openReview('/review?tab=journal');
    await screen.findByText('نوفمبر 2026: 9 أيام صباحاً، 7 مساءً، متوسط المزاج 3.9 · للوعي الذاتي');
    expect(screen.queryByText(/الالتزام بالعادات اليومية/)).toBeNull();
  });

  it('the commitment uses the digits of the setting', async () => {
    setDigits('arab');
    const walk = habit('walk', 'المشي');
    serveJournal({
      'GET /v1/settings': () => json(settings({ digits: 'arab' })),
      'GET /v1/habits': () => json([walk]),
      'GET /v1/habit-logs': () => json({ logs: DAYS.slice(0, 7).map((d) => log('walk', d)) }),
    });
    await openReview('/review?tab=journal');
    expect(await screen.findByText(/الالتزام بالعادات اليومية: .٥٠٪. \(٧ من ١٤\)/)).toBeTruthy();
  });

  it('one morning and one evening are written in one form: «يوم صباحاً، يوم مساءً» (M-1)', async () => {
    serveJournal({
      'GET /v1/journal': () => json({ entries: [entry('2026-09-03', 'morning'), entry('2026-09-03', 'evening')] }),
      'GET /v1/mood': () => json({ logs: [] }),
    });
    await openReview('/review?tab=journal');
    expect(await screen.findByText('سبتمبر 2026: يوم صباحاً، يوم مساءً، لا تسجيل للمزاج · للوعي الذاتي')).toBeTruthy();
  });

  it('shows the words of an entry', async () => {
    serveJournal();
    await openReview('/review?tab=journal');
    expect(await screen.findByText('ملاحظة الصباح')).toBeTruthy();
    expect(screen.getByText('أولوية الصباح')).toBeTruthy();
    expect(screen.getByText('إنجاز المساء')).toBeTruthy();
    expect(screen.getByText('تعلّمت الصبر')).toBeTruthy();
  });

  it('shows the feelings of the day as chips with the entry', async () => {
    serveJournal({}, [...novemberMood.slice(0, 6), { ...FEELING_MOOD, day: '2026-11-07', score: 3 }, ...novemberMood.slice(7)]);
    await openReview('/review?tab=journal');
    const list = await screen.findByRole('list', { name: 'إدخالات اليوميات' });
    const chips = within(list).getByRole('list', { name: 'المشاعر' });
    expect(within(chips).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['هدوء', 'تركيز']);
  });

  it('the month card says the days, the mood and that it is for self-awareness', async () => {
    serveJournal();
    await openReview('/review?tab=journal');
    expect(await screen.findByText('نوفمبر 2026: 9 أيام صباحاً، 7 مساءً، متوسط المزاج 3.9 · للوعي الذاتي')).toBeTruthy();
    expect(screen.getByText('أكتوبر 2026: يوم صباحاً، 0 مساءً، لا تسجيل للمزاج · للوعي الذاتي')).toBeTruthy();
  });

  it('reads about half a year of the journal and the mood, from the first of a month (the contract of fix round 1, I-1)', async () => {
    const s = serveJournal();
    await openReview('/review?tab=journal');
    await screen.findByRole('list', { name: 'إدخالات اليوميات' });
    expect(s.of('GET', '/v1/journal')[0]?.search).toContain('to=2026-11-14');
    expect(s.of('GET', '/v1/journal')[0]?.search).toContain('from=2026-05-01');
    expect(s.of('GET', '/v1/mood')[0]?.search).toContain('from=2026-05-01');
  });

  it('shows the first page of twenty from the server and adds the next on «عرض المزيد» (was: client PAGE_SIZE)', async () => {
    const many = Array.from({ length: 30 }, (_, i) => entry(`2026-10-${String(1 + i).padStart(2, '0')}`, 'morning')).filter((e) => e.day <= '2026-10-31');
    const all = logItems(many, []);
    const s = serveJournal({
      'GET /v1/journal': () => json({ entries: many }),
      'GET /v1/journal/log': (call) =>
        new URLSearchParams(call.search).get('cursor') === null
          ? json({ items: all.slice(0, 20), next_cursor: all[19]?.day + ':morning' })
          : json({ items: all.slice(20), next_cursor: null }),
    });
    await openReview('/review?tab=journal');
    const list = await screen.findByRole('list', { name: 'إدخالات اليوميات' });
    expect(within(list).getAllByRole('heading', { level: 4 })).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: 'عرض المزيد' }));
    await waitFor(() => expect(within(list).getAllByRole('heading', { level: 4 })).toHaveLength(30));
    expect(screen.queryByRole('button', { name: 'عرض المزيد' })).toBeNull();
    expect(s.of('GET', '/v1/journal/log')).toHaveLength(2);
  });

  it('empty: says there is no entry yet, with the way to start one', async () => {
    serveJournal({
      'GET /v1/journal': () => json({ entries: [] }),
      'GET /v1/mood': () => json({ logs: [] }),
      'GET /v1/journal/log': () => json({ items: [], next_cursor: null }),
    });
    await openReview('/review?tab=journal');
    expect(await screen.findByText('لا إدخالات بعد')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'بدء يومية الصباح' }).getAttribute('href')).toBe('/day/morning');
  });

  it('error and offline without a copy (the log is the page: its failure is the error)', async () => {
    serveJournal({ 'GET /v1/journal/log': () => json({ detail: 'خطأ' }, 500) });
    await openReview('/review?tab=journal');
    expect((await screen.findByRole('alert')).textContent).toContain('تعذّر التحميل');
    await act(async () => cleanup());
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    await openReview('/review?tab=journal');
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
  });

  it('the month cards failing leave the entries and say the cards are missing, with a retry', async () => {
    let fail = true;
    const s = serveJournal({ 'GET /v1/journal': () => (fail ? json({ detail: 'خطأ' }, 500) : json({ entries: novemberJournal() })) });
    await openReview('/review?tab=journal');
    expect(await screen.findByText('تعذّر عرض ملخص الأشهر')).toBeTruthy();
    expect((await screen.findByRole('list', { name: 'إدخالات اليوميات' })).textContent).toContain('ملاحظة الصباح');
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByText('نوفمبر 2026: 9 أيام صباحاً، 7 مساءً، متوسط المزاج 3.9 · للوعي الذاتي')).toBeTruthy();
    expect(s.of('GET', '/v1/journal').length).toBeGreaterThan(1);
  });
});

// ---------- the mood tab ----------

const dayN = (n: number): string => new Date(Date.UTC(2026, 9, 24 + n)).toISOString().slice(0, 10);
/** Design 9.5: the mood on the days of the walk averages 4.1, on the others 3.4. */
const STORY_SCORES = [4, 4, 4, 4, 4, 4, 5, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4];
const storyMood = STORY_SCORES.map((score, i) => ({ day: dayN(i), score, feelings: [], activities: [] }));
const storyLogs = STORY_SCORES.slice(0, 7).map((_, i) => log('walk', dayN(i)));
const OLD_WALK = habit('walk', 'المشي', { start_day: '2026-10-01' });

describe('the mood tab', () => {
  const serveMood = (over: Record<string, Handler> = {}) =>
    serve({
      'GET /v1/habits': () => json([OLD_WALK]),
      'GET /v1/habit-logs': () => json({ logs: storyLogs }),
      'GET /v1/mood': () => json({ logs: storyMood }),
      ...over,
    });

  // V3-09 criterion 3 (plan 3.12): «المزاج: 7 أيام / 30 يوماً», the average out of 5, the days with a mood and the
  // days at the top grade, for the last 7 days and the last 30 days up to today (2026-11-14).
  it('the 7 and 30 days card: the average, the days with a mood and the days at the top grade', async () => {
    const at = (day: string, score: number) => ({ day, score, feelings: [], activities: [] });
    const logs = [at('2026-11-14', 5), at('2026-11-13', 3), at('2026-11-08', 4), at('2026-11-04', 2), at('2026-10-10', 1)];
    serveMood({ 'GET /v1/mood': () => json({ logs }) });
    await openReview('/review?tab=mood');
    const card = await screen.findByRole('region', { name: 'المزاج: 7 أيام / 30 يوماً' });
    const span = within(card).getByRole('radiogroup', { name: 'مدة المزاج' });
    expect(within(span).getByRole('radio', { name: '7 أيام' }).getAttribute('aria-checked')).toBe('true');
    const figures = (): string[] => within(card).getAllByRole('listitem').map((li) => li.textContent?.replace(/\s+/g, ' ').trim() ?? '');
    expect(figures()).toEqual(['المتوسط 4 من 5', 'أيام التسجيل 3 من 7', 'أيام بأعلى درجة 1']);
    fireEvent.click(within(span).getByRole('radio', { name: '30 يوماً' }));
    expect(figures()).toEqual(['المتوسط 3.5 من 5', 'أيام التسجيل 4 من 30', 'أيام بأعلى درجة 1']);
  });

  it('the 7 and 30 days card without a mood in the span says so', async () => {
    serveMood({ 'GET /v1/mood': () => json({ logs: [{ day: '2026-10-01', score: 4, feelings: [], activities: [] }] }) });
    await openReview('/review?tab=mood');
    const card = await screen.findByRole('region', { name: 'المزاج: 7 أيام / 30 يوماً' });
    expect(card.textContent).toContain('لا مزاج مسجّل في هذه المدة');
  });

  it('draws the year grid with a label that says the days with a mood and their average', async () => {
    serveMood();
    await openReview('/review?tab=mood');
    const grid = await screen.findByRole('img', { name: /^المزاج في 2026/ });
    expect(grid.getAttribute('aria-label')).toBe('المزاج في 2026: 17 يوماً مسجّلة، المتوسط 3.7');
    expect(grid.querySelectorAll('[data-score]')).toHaveLength(17);
  });

  it('has a text key with the five grades, from the lowest to the highest', async () => {
    serveMood();
    await openReview('/review?tab=mood');
    const key = await screen.findByRole('list', { name: 'مفتاح درجات المزاج' });
    const items = within(key).getAllByRole('listitem');
    expect(items.map((li) => li.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['1 الأدنى', '2', '3', '4', '5 الأعلى']);
  });

  it('the five grades are five shades of one blue, and none is red', async () => {
    const all = [1, 2, 3, 4, 5].map((score, i) => ({ day: dayN(i), score, feelings: [], activities: [] }));
    serveMood({ 'GET /v1/mood': () => json({ logs: all }) });
    await openReview('/review?tab=mood');
    const grid = await screen.findByRole('img', { name: /^المزاج في 2026/ });
    const shades = new Set<string>();
    for (const cell of Array.from(grid.querySelectorAll('[data-score]'))) shades.add(`${cell.getAttribute('data-score')}:${/year-grade-(\d)/.exec(cell.getAttribute('class') ?? '')?.[1]}`);
    expect([...shades].sort()).toEqual(['1:1', '2:2', '3:3', '4:4', '5:5']);
    const css = readFileSync(join(import.meta.dirname, '../../src/charts/year-grid.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/signal|[^\w-]red[^\w-]/);
    // Grade 3 is the colour of the bars: the scale step it uses is --c-calm in both schemes (#71: the
    // bars moved from --c-blue to the calm sea green of the beach palette).
    expect(css).toMatch(/\.year-grade-3\s*\{[^}]*fill:\s*var\(--c-scale-3\)/);
    const tokens = readFileSync(join(import.meta.dirname, '../../src/styles/tokens.css'), 'utf8');
    const dark = tokens.indexOf('@media (prefers-color-scheme: dark)');
    for (const block of [tokens.slice(0, dark), tokens.slice(dark)]) {
      const value = (name: string): string | undefined => new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6});`).exec(block)?.[1];
      expect(value('--c-scale-3')).toBeDefined();
      expect(value('--c-scale-3')).toBe(value('--c-calm'));
    }
  });

  it('shows the mood of the activities: 4.1 on its days, 3.4 on the others, for self-awareness', async () => {
    serveMood();
    await openReview('/review?tab=mood');
    expect(await screen.findByText('المشي: 4.1 في أيامه، و3.4 في غيرها · للوعي الذاتي')).toBeTruthy();
  });

  it('reads the mood of the year and the logs of the same days', async () => {
    const s = serveMood();
    await openReview('/review?tab=mood');
    await screen.findByRole('img', { name: /^المزاج في 2026/ });
    expect(s.of('GET', '/v1/mood')[0]?.search).toContain('from=2026-01-01');
    expect(s.of('GET', '/v1/mood')[0]?.search).toContain('to=2026-11-14');
    expect(s.of('GET', '/v1/habit-logs')[0]?.search).toContain('from=2026-01-01');
  });

  it('with fewer than five days: «لا بيانات كافية», and the grid still shows what there is', async () => {
    serveMood({ 'GET /v1/mood': () => json({ logs: storyMood.slice(0, 4) }) });
    await openReview('/review?tab=mood');
    expect(await screen.findByText('لا بيانات كافية')).toBeTruthy();
    expect(screen.getByRole('img', { name: /4 أيام/ })).toBeTruthy();
    expect(screen.queryByText(/في أيامه/)).toBeNull();
  });

  it('a habit with only four days on one side has no line', async () => {
    serveMood({ 'GET /v1/habit-logs': () => json({ logs: storyLogs.slice(0, 4) }) });
    await openReview('/review?tab=mood');
    expect(await screen.findByText('لا بيانات كافية')).toBeTruthy();
  });

  it('empty: no mood at all says so, with the way to log one', async () => {
    serveMood({ 'GET /v1/mood': () => json({ logs: [] }) });
    await openReview('/review?tab=mood');
    expect(await screen.findByText('لا مزاج مسجَّل بعد')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'إغلاق اليوم' }).getAttribute('href')).toBe('/day/evening');
  });

  it('error, and offline without a copy', async () => {
    serveMood({ 'GET /v1/mood': () => json({ detail: 'خطأ' }, 500) });
    await openReview('/review?tab=mood');
    expect((await screen.findByRole('alert')).textContent).toContain('تعذّر التحميل');
    await act(async () => cleanup());
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    await openReview('/review?tab=mood');
    expect(await screen.findByText('لا نسخة محفوظة بعد')).toBeTruthy();
  });
});

describe('the pages of the review hold no watch figure and no gendered address', () => {
  it('the month card and the week speak in numbers and nouns', async () => {
    serve({
      'GET /v1/journal': () => json({ entries: novemberJournal() }),
      'GET /v1/mood': () => json({ logs: novemberMood }),
      'GET /v1/journal/log': () => json({ items: logItems(novemberJournal()), next_cursor: null }),
      'GET /v1/journal/stats': () => json({ month: '2026-11', month_days: 30, days_elapsed: 14, days_written: 9, streak_current: 0, written_days: [] }),
    });
    await openReview('/review?tab=journal');
    await screen.findByRole('list', { name: 'إدخالات اليوميات' });
    expect(document.body.textContent).not.toMatch(/نوم|تعافي|طاقة|ضربات/);
  });
});
