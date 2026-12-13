// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PaceLine } from '../../src/charts/PaceLine';
import { fmt } from '../../src/lib/format';
import GoalDetailPage from '../../src/pages/goals/detail';
import GoalsPage from '../../src/pages/goals/index';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { detailGoals, PACE, serve } from '../helpers/goal-detail-fixtures';
import { aggregate, goals, NOON_RIYADH } from '../helpers/goals-fixtures';

// D-159: every visible date of the goals pages is a Gregorian date in words, never raw ISO numbers, and no
// Hijri (Umm al-Qura) date stands beside it: the element that holds a Gregorian month name, and its parent,
// hold no «هـ» and no Hijri month name.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const GREGORIAN = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
/** The Hijri marker and the Umm al-Qura month names, each as a whole word. */
const HIJRI = /هـ|(?<!\p{L})(?:محرم|صفر|ربيع الأول|ربيع الآخر|جمادى الأولى|جمادى الآخرة|رجب|شعبان|رمضان|شوال|ذو القعدة|ذو الحجة)(?!\p{L})/u;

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

afterEach(async () => {
  cleanup();
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const hasWord = (text: string, words: readonly string[]): boolean => words.some((w) => text.includes(w));

/** The elements of `root` whose OWN text holds a Gregorian month name. */
function gregorianTexts(root: Element): Element[] {
  const found: Element[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (hasWord(node.textContent ?? '', GREGORIAN) && node.parentElement) found.push(node.parentElement);
  }
  return found;
}

/** A day written as raw ISO numbers («2026-11-23», in either digit set) is a date with no Gregorian month
 *  name, so the month-name check above cannot see it. Any text node of `root` (SVG
 *  `<text>` and `<title>` included) that still holds one fails. */
const ISO_DAY = /[0-9٠-٩۰-۹]{4}-[0-9٠-٩۰-۹]{2}-[0-9٠-٩۰-۹]{2}/;
function rawIsoDays(root: Element): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const match = ISO_DAY.exec(node.textContent ?? '');
    if (match) found.push(`${node.parentElement?.tagName.toLowerCase() ?? '?'}: ${match[0]}`);
  }
  return found;
}

/** The Gregorian dates of `root` with a Hijri date in their element or its parent. */
function withHijri(root: Element): string[] {
  return gregorianTexts(root)
    .filter((el) => HIJRI.test(el.textContent ?? '') || HIJRI.test((el.parentElement ?? el).textContent ?? ''))
    .map((el) => (el.textContent ?? '').slice(0, 80));
}

/** The goals served the way goals.test.tsx serves them, with one card that carries dates. */
function serveGoals(): void {
  const data = goals();
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const request = input as Request;
    const url = new URL(request.url);
    const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.pathname === '/v1/goals') return json(data);
    if (url.pathname === '/v1/settings') {
      return json({ mission: '', vision: '', digits: 'latn', ai_lines: 2, ai_tone: 'direct', ai_checkin: 'evening', late_notice_enabled: true, late_notice_time: '20:00', time_zone: 'Asia/Riyadh', week_start: 'sun', goal_columns: { outcomes: [], milestones: [], cards: [] }, day_reminders: { morning: null, evening: null, weekly: null }, breath_prefs: null, breath_weekly_target_min: null, focus_daily_target_min: null });
    }
    return new Response(JSON.stringify({ items: [], detail: 'not found' }), { status: url.pathname.startsWith('/v1/') ? 200 : 404, headers: { 'Content-Type': 'application/json' } });
  });
}

async function openGoals(view: string): Promise<Element> {
  history.replaceState(null, '', `/goals?view=${view}`);
  serveGoals();
  const { container } = render(
    <LocationProvider>
      <GoalsPage />
    </LocationProvider>,
  );
  await screen.findByRole('radiogroup', { name: 'العرض' });
  return container;
}

describe('the dates of the goals pages: Gregorian, in words, no Hijri (D-159)', () => {
  it('the Hijri check sees a Hijri date beside a Gregorian one (it is not a no-op)', () => {
    const host = document.createElement('div');
    host.innerHTML = '<p>23 نوفمبر (13 جمادى الآخرة 1448 هـ)</p><p><span>24 نوفمبر</span> <span>رجب</span></p><div><p>25 نوفمبر</p></div>';
    expect(withHijri(host)).toEqual(['23 نوفمبر (13 جمادى الآخرة 1448 هـ)', '24 نوفمبر']);
  });

  it('the raw-day check sees an ISO day, in an SVG text too (it is not a no-op)', () => {
    const host = document.createElement('div');
    host.innerHTML = '<svg><text>2026-11-23</text></svg><p>٢٠٢٦-١١-٢٣</p><p>23 نوفمبر</p>';
    expect(rawIsoDays(host)).toEqual(['text: 2026-11-23', 'p: ٢٠٢٦-١١-٢٣']);
  });

  it('the pace chart writes both ends as a short Gregorian day alone, never as ISO numbers', () => {
    const { container } = render(<PaceLine pace={PACE} label="الوتيرة" />);
    const ends = [...container.querySelectorAll('.pace-end')].map((el) => el.textContent ?? '');
    expect(ends).toContain(fmt.dayShort(PACE.start_day));
    expect(ends).toContain(fmt.dayShort(PACE.due_day));
    expect(rawIsoDays(container)).toEqual([]);
    expect(withHijri(container)).toEqual([]);
  });

  it('every_visible_date_is_gregorian: the tree, with the cycle card and the dates of the milestones and cards', async () => {
    const container = await openGoals('tree');
    await screen.findByText('الدورة 1');
    const dates = gregorianTexts(container);
    expect(dates.length).toBeGreaterThan(5);
    expect(withHijri(container)).toEqual([]);
    expect(rawIsoDays(container)).toEqual([]);
  });

  it('every_visible_date_is_gregorian: the due view, the timeline and the horizons', async () => {
    for (const view of ['due', 'timeline', 'horizons']) {
      const container = await openGoals(view);
      if (view === 'due') await screen.findByText('متأخرة (1)');
      if (view === 'horizons') await screen.findByText(/أولويتان مفتوحتان|يظهر عند الاتصال|جارٍ التحميل/);
      expect(gregorianTexts(container).length, view).toBeGreaterThan(0);
      expect(withHijri(container), view).toEqual([]);
      expect(rawIsoDays(container), view).toEqual([]);
      cleanup();
    }
  });

  it('every_visible_date_is_gregorian: a big goal and a card page, with the pace, the milestones and the fields', async () => {
    for (const ref of ['G-00000001', 'c-health']) {
      history.replaceState(null, '', `/goals/${ref}`);
      const withRollUp = detailGoals();
      const data = { ...withRollUp, outcomes: withRollUp.outcomes.map((o) => (o.code === 'G-00000001' ? { ...o, aggregate: aggregate({ completion: 0.5, children_counted: 1, children_total: 1, measured: 1, children: [{ child_ref: 'c-health', weight: 1, completion: 0.5 }] }) } : o)) };
      serve(fetchMock, { goals: data, pace: ref === 'G-00000001' ? PACE : 404 });
      const { container } = render(
        <LocationProvider>
          <GoalDetailPage params={{ ref }} />
        </LocationProvider>,
      );
      await screen.findByRole('heading', { level: 1, name: ref === 'c-health' ? 'خطة اللياقة' : /الصحة الجسدية/ });
      await screen.findByRole('region', { name: 'المحطات' });
      expect(gregorianTexts(container).length, ref).toBeGreaterThan(ref === 'c-health' ? 0 : 2);
      expect(withHijri(container), ref).toEqual([]);
      expect(rawIsoDays(container), ref).toEqual([]);
      cleanup();
    }
  });
});
