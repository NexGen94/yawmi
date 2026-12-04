// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { App } from '../../src/app';
import { clearAllDrafts } from '../../src/data/drafts';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { fmt, setDigits } from '../../src/lib/format';
import { pruneOldDrafts } from '../../src/pages/day/draft';
import { setCurrentUser } from '../../src/sync/scope';
import { reviewPoll } from '../../src/review/data';
import { clearOutbox, closeDb, enqueue } from '../../src/sync/outbox';
import { consent, insightOut, json, settings, stubServer, type Handler } from '../helpers/ai-fixtures';
import { goals } from '../helpers/goals-fixtures';
import { habit } from '../helpers/today-fixtures';
import { tokenFor } from '../helpers/tokens';

// The weekly ritual (W13, B, م9): three optional questions on the week tab, kept on this device only,
// under the key of the person and the first day of the week. Saturday 2026-11-14 noon in Riyadh; the
// week runs Sunday 8 to Saturday 14 (Monday 9 to Sunday 15 when the person's week starts on Monday).

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const NOW = '2026-11-14T09:00:00Z';
const USER = '0190f0a0-0000-7000-8000-000000000001';
const OTHER = '0190f0a0-0000-7000-8000-000000000002';
const key = (user: string, weekStart: string): string => `yawmi.draft.u.${user}.ritual.${weekStart}`;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  setCurrentUser(null);
  resetCalendar();
  history.replaceState(null, '', '/review?tab=week');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  setDigits('latn');
});

afterEach(() => {
  closeDb();
  setCurrentUser(null);
  resetCalendar();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const weekly = (over: Partial<ReturnType<typeof insightOut>> = {}) =>
  insightOut({ kind: 'weekly', day: '2026-11-08', lines: ['الموضوع المتكرر: ضغط العمل مساءً.', 'المساء أقل من الصباح.'], ...over });

function serve(over: Record<string, Handler> = {}, prefs: Parameters<typeof settings>[0] = {}) {
  return stubServer({
    'GET /v1/settings': () => json(settings(prefs)),
    'GET /v1/habits': () => json([habit('walk', 'المشي')]),
    'GET /v1/habit-logs': () => json({ logs: [] }),
    'GET /v1/journal': () => json({ entries: [] }),
    'GET /v1/mood': () => json({ logs: [] }),
    'GET /v1/reviews': () => json({ items: [] }),
    'GET /v1/goals': () => json(goals()),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
    'POST /v1/insights/weekly': () => json(weekly()),
    ...over,
  });
}

async function openWeek(): Promise<HTMLElement> {
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'المراجعة' });
  return (await screen.findByRole('region', { name: 'طقس الأسبوع' })) as HTMLElement;
}

const QUESTIONS = ['ما الذي نجح؟', 'ما الذي تعثّر؟', 'ما الخطوة الصغيرة القادمة؟'] as const;
const field = (name: string): HTMLTextAreaElement => screen.getByRole('textbox', { name }) as HTMLTextAreaElement;
const type = (name: string, value: string): void => {
  fireEvent.input(field(name), { target: { value } });
};
const saveButton = (): HTMLButtonElement => screen.getByRole('button', { name: 'حفظ المراجعة' }) as HTMLButtonElement;

describe('the weekly ritual', () => {
  it('three_optional_questions', async () => {
    serve();
    const card = await openWeek();
    for (const name of QUESTIONS) {
      expect(field(name).tagName).toBe('TEXTAREA');
      expect(field(name).maxLength).toBe(400);
    }
    expect(within(card).getAllByRole('textbox')).toHaveLength(3);
    expect(card.textContent).toContain('الكتابة اختيارية');
  });

  it('save_needs_one_answer', async () => {
    setCurrentUser(USER);
    serve();
    const card = await openWeek();
    expect(saveButton().disabled).toBe(true);
    // the reason is written next to the button, and the button points at it
    const reason = within(card).getByText('يلزم جواب واحد على الأقل للحفظ');
    expect(saveButton().getAttribute('aria-describedby')).toBe(reason.id);
    type('ما الذي نجح؟', '   ');
    expect(saveButton().disabled).toBe(true);
    type('ما الذي نجح؟', 'المشي كل يوم');
    expect(saveButton().disabled).toBe(false);
    expect(within(card).queryByText('يلزم جواب واحد على الأقل للحفظ')).toBeNull();
  });

  it('saved_on_device_per_user_and_week', async () => {
    setCurrentUser(USER);
    serve();
    let card = await openWeek();
    type('ما الذي نجح؟', 'المشي كل يوم');
    type('ما الخطوة الصغيرة القادمة؟', 'نوم مبكر');
    fireEvent.click(saveButton());
    const stored = await waitFor(() => {
      const raw = localStorage.getItem(key(USER, '2026-11-08'));
      expect(raw).not.toBeNull();
      return JSON.parse(raw ?? '{}') as Record<string, string>;
    });
    expect(stored).toMatchObject({ worked: 'المشي كل يوم', next: 'نوم مبكر' });
    expect(card.textContent).toContain('حُفظت على هذا الجهاز');
    // coming back to the page shows what was kept
    await act(async () => cleanup());
    card = await openWeek();
    expect(field('ما الذي نجح؟').value).toBe('المشي كل يوم');
    await act(async () => cleanup());
    // another person on the same browser sees nothing
    setCurrentUser(OTHER);
    await openWeek();
    expect(field('ما الذي نجح؟').value).toBe('');
    await act(async () => cleanup());
    setCurrentUser(USER);
    // the day drafts' sweep never touches it, and a sign-out clears it
    pruneOldDrafts('2026-12-30');
    expect(localStorage.getItem(key(USER, '2026-11-08'))).not.toBeNull();
    clearAllDrafts();
    expect(localStorage.getItem(key(USER, '2026-11-08'))).toBeNull();
  });

  it('writes nothing when nobody is signed in, and says why save is off', async () => {
    serve();
    const card = await openWeek();
    type('ما الذي نجح؟', 'نص');
    expect(saveButton().disabled).toBe(true);
    expect(within(card).getByText('الحفظ على هذا الجهاز يحتاج تسجيل الدخول')).toBeTruthy();
    expect(Object.keys(localStorage).filter((k) => k.includes('ritual'))).toEqual([]);
  });

  it('tells it when the device refuses the words', async () => {
    setCurrentUser(USER);
    serve();
    const card = await openWeek();
    type('ما الذي نجح؟', 'نص');
    // a device that keeps everything but refuses these words (full, or blocked)
    const real = localStorage;
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => real.getItem(k),
      setItem: (k: string, v: string) => {
        if (k.includes('ritual')) throw new DOMException('full', 'QuotaExceededError');
        real.setItem(k, v);
      },
      removeItem: (k: string) => real.removeItem(k),
      key: (i: number) => real.key(i),
      get length() {
        return real.length;
      },
    });
    fireEvent.click(saveButton());
    expect((await within(card).findByRole('alert')).textContent).toContain('تعذّر الحفظ على هذا الجهاز');
    expect(card.textContent).not.toContain('حُفظت');
  });

  it('a held page writes no ritual under either person (the person it began for or the one another tab stored), and the page says it was not kept', async () => {
    setCurrentUser(USER);
    serve();
    const card = await openWeek();
    type('ما الذي نجح؟', 'نص يخص الأول');
    // another tab stored B and no event reached this tab (a stale tab): this page is still A's
    localStorage.setItem('yawmi.user', OTHER);
    fireEvent.click(saveButton());
    expect(Object.keys(localStorage).filter((k) => k.includes('ritual'))).toEqual([]);
    expect((await within(card).findByRole('alert')).textContent).toContain('تعذّر الحفظ على هذا الجهاز');
    expect(card.textContent).not.toContain('حُفظت');
  });

  it('copy_does_not_claim_sync', async () => {
    setCurrentUser(USER);
    serve();
    const card = await openWeek();
    expect(card.textContent).toContain('على هذا الجهاز');
    type('ما الذي نجح؟', 'نص');
    fireEvent.click(saveButton());
    await within(card).findByText(/حُفظت على هذا الجهاز/);
    const text = card.textContent ?? '';
    expect(text).toContain('تسجيل الخروج');
    expect(text).not.toContain('المراجعات السابقة');
    for (const word of ['مزامنة', 'تتزامن', 'على الخادم', 'السحابة', 'جميع الأجهزة']) expect(text).not.toContain(word);
  });

  it('week_start_from_prefs', async () => {
    setCurrentUser(USER);
    setCalendar({ weekStart: 'mon' });
    serve({}, { week_start: 'mon' });
    const card = await openWeek();
    // Saturday 14: the week runs Monday 9 to Sunday 15
    expect(card.textContent).toContain(`من ${fmt.dayShort('2026-11-09')} إلى ${fmt.dayShort('2026-11-15')}`);
    expect(card.textContent).toContain(fmt.hijri('2026-11-09'));
    type('ما الذي نجح؟', 'نص');
    fireEvent.click(saveButton());
    await waitFor(() => expect(localStorage.getItem(key(USER, '2026-11-09'))).not.toBeNull());
    expect(localStorage.getItem(key(USER, '2026-11-08'))).toBeNull();
  });

  it('opens the main column, before the numbers; the AI card keeps its place in the side column (D-118)', async () => {
    serve();
    const card = await openWeek();
    const heading = (el: Element): string | undefined => document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent ?? undefined;
    const main = [...document.querySelectorAll('.review-main > section, .review-main > div')];
    const titles = main.map(heading);
    expect(titles.indexOf('طقس الأسبوع')).toBe(0);
    expect(titles.indexOf('هذا الأسبوع')).toBeGreaterThan(titles.indexOf('طقس الأسبوع'));
    expect(main).toContain(card);
    // the existing AI entry point is where it was before this task: the side column, untouched
    const side = [...document.querySelectorAll('.review-side > section, .review-side > div')].map(heading);
    expect(side).toContain('مراجعة الأسبوع');
    expect(titles).not.toContain('مراجعة الأسبوع');
  });

  it('says in a hint under each question that a few words are enough, without blame', async () => {
    serve();
    const card = await openWeek();
    for (const hint of ['ولو كان صغيراً.', 'وصف لما حدث، بلا بحث عن مسؤول.', 'خطوة واحدة تكفي.']) expect(card.textContent).toContain(hint);
    // each field is described by its hint
    for (const name of QUESTIONS) expect(field(name).getAttribute('aria-describedby')).toContain('-hint');
  });

  it('shows the Hijri range beside the Gregorian range of the week', async () => {
    serve();
    await openWeek();
    const range = (await screen.findAllByText(new RegExp(`من ${fmt.dayShort("2026-11-08")} إلى ${fmt.dayShort("2026-11-14")}`)))[0] as HTMLElement;
    expect(range.closest('.card')?.textContent).toContain(fmt.hijri('2026-11-08'));
    expect(range.closest('.card')?.textContent).toContain(fmt.hijri('2026-11-14'));
  });
});

describe('the weekly ritual and the AI', () => {
  // A write goes out for the person in force only (SEC-5): the person is signed in, with their token.
  beforeEach(() => {
    setCurrentUser(USER);
    setAccessToken(tokenFor(USER));
  });
  afterEach(() => clearAccessToken());

  it('ritual_text_never_sent', async () => {
    const s = serve();
    await openWeek();
    type('ما الذي تعثّر؟', 'كلمات خاصة جداً');
    fireEvent.click(saveButton());
    fireEvent.click(await screen.findByRole('button', { name: 'توليد مراجعة الأسبوع' }));
    await screen.findByText('المساء أقل من الصباح.');
    const post = s.of('POST', '/v1/insights/weekly');
    expect(post).toHaveLength(1);
    expect(Object.keys(post[0]?.body as object).sort()).toEqual(['day', 'regenerate']);
    expect(JSON.stringify(s.calls.map((c) => c.body))).not.toContain('كلمات خاصة جداً');
  });

  it('ai_lines_capped', async () => {
    const lines = ['سطر أول.', 'سطر ثانٍ.', 'سطر ثالث.'];
    serve({ 'POST /v1/insights/weekly': () => json(weekly({ lines })) }, { ai_lines: 2 });
    await openWeek();
    fireEvent.click(await screen.findByRole('button', { name: 'توليد مراجعة الأسبوع' }));
    // three lines with two allowed: the guard refuses the reply
    expect(await screen.findByText('تعذّر التحليل اليوم')).toBeTruthy();
    expect(screen.queryByText('سطر ثالث.')).toBeNull();
    await act(async () => cleanup());

    serve({ 'POST /v1/insights/weekly': () => json(weekly({ lines: lines.slice(0, 2) })) }, { ai_lines: 2 });
    await openWeek();
    fireEvent.click(await screen.findByRole('button', { name: 'توليد مراجعة الأسبوع' }));
    expect(await screen.findByText('سطر أول.')).toBeTruthy();
    expect(screen.getByText('سطر ثانٍ.')).toBeTruthy();
  });
});

describe('the week tab and the outbox', () => {
  it('keeps the words being typed when an event leaves the outbox: the tab is not read again under them', async () => {
    reviewPoll.pendingMs = 20;
    try {
      const s = serve();
      await enqueue('journal_saved', { part: 'morning', day: '2026-11-12', answers: { note: 'كُتب بلا اتصال' } }, new Date('2026-11-12T05:00:00Z'));
      const card = await openWeek();
      type('ما الذي نجح؟', 'كلمات لم تُحفظ بعد');
      // the tab has read the outbox by now (a few milliseconds of IndexedDB), then the event leaves it
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
      await clearOutbox();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
      expect(s.of('GET', '/v1/journal')).toHaveLength(1);
      expect(card.isConnected).toBe(true);
      expect(field('ما الذي نجح؟').value).toBe('كلمات لم تُحفظ بعد');
    } finally {
      reviewPoll.pendingMs = 2000;
    }
  });
});

describe('the week tab and a reload of its data', () => {
  it('keeps the words being typed when the plan is read again: the tab goes back to loading and returns', async () => {
    let reads = 0;
    let release: (() => void) | undefined;
    serve({
      'GET /v1/goals': async () => {
        reads += 1;
        if (reads === 1) return json({ detail: 'down' }, 500);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return json(goals());
      },
    });
    await openWeek();
    type('ما الذي نجح؟', 'كلمات لم تُحفظ بعد');
    fireEvent.click(await screen.findByRole('button', { name: 'قراءة الخطة ثانية' }));
    // the tab is loading now: the questions are not on the screen
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'ما الذي نجح؟' })).toBeNull());
    await act(async () => release?.());
    await screen.findByRole('region', { name: 'طقس الأسبوع' });
    expect(field('ما الذي نجح؟').value).toBe('كلمات لم تُحفظ بعد');
  });
});
