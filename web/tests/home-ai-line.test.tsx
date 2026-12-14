// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '../src/pages/home/index';
import { closeDb } from '../src/sync/outbox';
import { card } from './helpers/ai-fixtures';
import { morningInsight, NOON_RIYADH, routeFetch, STORY_HABITS, todayOut } from './helpers/today-fixtures';
import { homeCardsLoaded, showAllHomeCards } from './helpers/home-layout';

// m12 (D-106): the AI lines of the day summary say where they came from («لماذا هذا؟») and hide with
// one tap («إخفاء») that a toast can take back. With no accepted insight a plain line from today's numbers
// stands in, with «كيف حُسب» and no «تقدير».

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const LINE_1 = 'إنجاز العادات أعلى في أيام المشي.';
const LINE_2 = 'المحطة O1 متأخرة يومين.';
const insight = (): ReturnType<typeof morningInsight> =>
  morningInsight({
    lines: [LINE_1, LINE_2],
    source_ids: ['habit:walk', 'goal:O1'],
    cards: [card('habit:walk'), card('goal:O1')],
    days: ['2026-11-09', '2026-11-10'],
  });

async function home(data: Parameters<typeof routeFetch>[1] = {}): Promise<void> {
  routeFetch(fetchMock, { settings: { ai_checkin: 'morning' }, today: todayOut(STORY_HABITS, { insight: insight() }), ...data });
  render(<HomePage />);
  await screen.findByText('3 من 6');
  await homeCardsLoaded();
}

const lineBlock = (text: string): HTMLElement => (screen.getByText(text).closest('.ai-line') as HTMLElement);

describe('an AI line: «لماذا هذا؟»', () => {
  it('is a disclosure: aria-expanded and aria-controls, and it shows where the line came from', async () => {
    await home();
    const block = lineBlock(LINE_1);
    const why = within(block).getByRole('button', { name: 'لماذا هذا؟' });
    expect(why.getAttribute('aria-expanded')).toBe('false');
    // folded: the panel is not drawn, so aria-controls does not name it (an id that is not in the page)
    expect(why.hasAttribute('aria-controls')).toBe(false);
    fireEvent.click(why);
    expect(why.getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(why.getAttribute('aria-controls') ?? '') as HTMLElement;
    // the sources the SummaryInsight carries: the count, the cards' labels and the days
    expect(panel.textContent).toContain('من أي بيانات');
    expect(panel.textContent).toContain('مصدرين');
    expect(panel.textContent).toContain('9 نوفمبر');
    fireEvent.click(why);
    expect(why.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the line an estimate: «تقدير» stays on the AI line', async () => {
    await home();
    expect(screen.getByText(/تقدير/)).toBeTruthy();
  });

  it('says so honestly when the line carries no detail about its sources', async () => {
    await home({ today: todayOut(STORY_HABITS, { insight: morningInsight({ lines: [LINE_1], source_ids: [], cards: [], days: [] }) }) });
    fireEvent.click(within(lineBlock(LINE_1)).getByRole('button', { name: 'لماذا هذا؟' }));
    expect(lineBlock(LINE_1).textContent).toContain('لم يُرفق');
  });
});

describe('an AI line: where it came from is said once', () => {
  it('shows the sources and the days only in the disclosure, and the cards of the sources always', async () => {
    await home();
    // closed: the cards stay (they are the sources), the group facts are not repeated under the line
    expect(document.querySelectorAll('.ai-card').length).toBeGreaterThan(0);
    expect(screen.queryByText(/استناداً إلى/)).toBeNull();
    expect(screen.queryByText(/من أيام/)).toBeNull();
    fireEvent.click(within(lineBlock(LINE_1)).getByRole('button', { name: 'لماذا هذا؟' }));
    // open: once, each day as a short Gregorian date
    const summary = document.querySelector('.day-summary') as HTMLElement;
    expect(summary.textContent?.match(/استناداً إلى/g)).toHaveLength(1);
    expect(summary.textContent?.match(/من أيام/g)).toHaveLength(1);
    expect(summary.textContent).toContain('من أيام: 9 نوفمبر، 10 نوفمبر.');
    expect(summary.textContent).not.toContain('هـ');
  });
});

describe('an AI line: «إخفاء»', () => {
  it('keeps the focus in the summary: the next «لماذا هذا؟», then the heading when none is left', async () => {
    await home();
    const hide1 = within(lineBlock(LINE_1)).getByRole('button', { name: /إخفاء/ });
    hide1.focus();
    fireEvent.click(hide1);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(within(lineBlock(LINE_2)).getByRole('button', { name: 'لماذا هذا؟' }));
    const hide2 = within(lineBlock(LINE_2)).getByRole('button', { name: /إخفاء/ });
    hide2.focus();
    fireEvent.click(hide2);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'ملخص اليوم' }));
  });

  it('hiding the last line of two when the other came first also lands on the heading', async () => {
    await home();
    const hide2 = within(lineBlock(LINE_2)).getByRole('button', { name: /إخفاء/ });
    hide2.focus();
    fireEvent.click(hide2);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'ملخص اليوم' }));
  });

  it('hides the line, shows the toast «تراجع», and «تراجع» brings it back', async () => {
    await home();
    const hide = within(lineBlock(LINE_1)).getByRole('button', { name: /إخفاء/ });
    expect(hide.textContent).toContain('إخفاء');
    fireEvent.click(hide);
    expect(screen.queryByText(LINE_1)).toBeNull();
    // the other line stays
    expect(screen.getByText(LINE_2)).toBeTruthy();
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    fireEvent.click(undo);
    expect(await screen.findByText(LINE_1)).toBeTruthy();
  });

  it('with every line hidden, the kicker, the sources and the days go too, and «تراجع» brings them back', async () => {
    await home();
    fireEvent.click(within(lineBlock(LINE_1)).getByRole('button', { name: /إخفاء/ }));
    fireEvent.click(within(lineBlock(LINE_2)).getByRole('button', { name: /إخفاء/ }));
    expect(screen.queryByText(/تقدير/)).toBeNull();
    expect(document.querySelector('.summary-insight')).toBeNull();
    expect(screen.queryByText(/من أيام/)).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText(LINE_2)).toBeTruthy();
    expect(screen.getByText(/تقدير/)).toBeTruthy();
  });

  it('a habit logged after a line was hidden takes the page note: «تراجع» then undoes the log', async () => {
    await home();
    fireEvent.click(within(lineBlock(LINE_1)).getByRole('button', { name: /إخفاء/ }));
    expect(await screen.findByText('أُخفي هذا السطر.')).toBeTruthy();
    const row = within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByText('القراءة').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { pressed: false }));
    await waitFor(() => expect(screen.queryByText('أُخفي هذا السطر.')).toBeNull());
    expect(await screen.findByText(/سُجّل: القراءة/)).toBeTruthy();
  });

  it('is remembered on this device, keyed by day and kicker (a new render keeps it hidden)', async () => {
    await home();
    fireEvent.click(within(lineBlock(LINE_1)).getByRole('button', { name: /إخفاء/ }));
    const stored = localStorage.getItem('yawmi.ai-hidden') ?? '';
    expect(stored).toContain('2026-11-10');
    expect(stored).toContain('رؤية الصباح');
    cleanup();
    await home();
    expect(screen.queryByText(LINE_1)).toBeNull();
    expect(screen.getByText(LINE_2)).toBeTruthy();
  });

  it('keeps the page rendering when storage throws, on a read and on a write', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await home();
    expect(screen.getByText(LINE_1)).toBeTruthy();
    fireEvent.click(within(lineBlock(LINE_1)).getByRole('button', { name: /إخفاء/ }));
    // hidden for this visit even though it could not be stored
    expect(screen.queryByText(LINE_1)).toBeNull();
  });

  it('has a hide button of 44px or more (the rule is in home.css)', async () => {
    await home();
    const css = (await import('node:fs')).readFileSync(
      (await import('node:path')).join((await import('node:path')).resolve(import.meta.dirname, '..'), 'src/pages/home/home.css'),
      'utf8',
    );
    expect(/\.ai-x \{([^}]*)\}/.exec(css)?.[1]).toMatch(/min-block-size: var\(--hit\)/);
  });
});

describe('no accepted insight: the plain line from today\'s numbers', () => {
  it('shows the numbers with «كيف حُسب» and no «تقدير»', async () => {
    await home({ today: todayOut(STORY_HABITS, { insight: null }) });
    const plain = (await screen.findByText(/3 من 6/, { selector: '.ai-line .ai-t' })).closest('.ai-line') as HTMLElement;
    expect(plain.textContent).toContain('كيف حُسب: من أرقام اليوم على هذا الجهاز، بلا ذكاء اصطناعي.');
    expect(plain.textContent).not.toContain('تقدير');
    expect(screen.queryByText(/تقدير/)).toBeNull();
  });

  it('says the count with its noun in agreement: «أُنجز 3 من 6 عادات اليوم»', async () => {
    await home({ today: todayOut(STORY_HABITS, { insight: null }) });
    const plain = await screen.findByText(/3 من 6/, { selector: '.ai-line .ai-t' });
    expect(plain.textContent).toContain('أُنجز 3 من 6 عادات اليوم');
    expect(plain.textContent).not.toContain('عادات منجزة');
  });

  it('can be hidden too, and comes back with «تراجع»', async () => {
    await home({ today: todayOut(STORY_HABITS, { insight: null }) });
    const plain = (await screen.findByText(/3 من 6/, { selector: '.ai-line .ai-t' })).closest('.ai-line') as HTMLElement;
    fireEvent.click(within(plain).getByRole('button', { name: /إخفاء/ }));
    await waitFor(() => expect(document.querySelector('.ai-line')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'تراجع' }));
    expect(await screen.findByText(/3 من 6/, { selector: '.ai-line .ai-t' })).toBeTruthy();
  });

  it('is not drawn for a day with no habit due (there is no number to say)', async () => {
    routeFetch(fetchMock, { habits: [], today: todayOut([], { insight: null }) });
    render(<HomePage />);
    await screen.findByText(/لا عادات مستحقة اليوم/);
    expect(document.querySelector('.ai-line')).toBeNull();
  });
});

// the board hides some cards until they are asked for (home/layout.ts): these tests read them
beforeEach(async () => {
  await showAllHomeCards();
});
