// @vitest-environment happy-dom
// V3-08 «إنجازاتي» on /habits/achievements: two columns (what was reached and the grace days; what is not
// reached yet and what comes next), two returns of one habit shown apart, «عرض الأقدم», grace words that
// follow the grace days the server gives, the grace use said once, and the celebration card named by the
// milestone itself. The server is stubbed; IndexedDB is real (the device markers).
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import type { components } from '../../src/api/schema';
import { App } from '../../src/app';
import { setDigits } from '../../src/lib/format';
import { HabitAchievementsCard } from '../../src/pages/habits/achievements/HabitAchievementsCard';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { consent, json, settings, stubServer, type Handler } from '../helpers/ai-fixtures';
import { goals } from '../helpers/goals-fixtures';
import { habit as habitOut } from '../helpers/today-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';

type AchievementsOut = components['schemas']['AchievementsOut'];
type HabitAchievements = components['schemas']['HabitAchievementsOut'];

const TODAY = '2026-11-10';

const row = (over: Partial<HabitAchievements> = {}): HabitAchievements => ({
  code: 'read',
  title_ar: 'القراءة',
  unit: 'day',
  active: true,
  streak: 12,
  best: 12,
  grace_used: [],
  grace_left: 2,
  earned: [{ kind: 'week', earned_on: '2026-11-04' }],
  upcoming: { kind: 'month', have: 12, need: 30 },
  ...over,
});

const out = (over: Partial<AchievementsOut> = {}): AchievementsOut => ({
  today: TODAY,
  grace_per_month: 2,
  rest_weekday: 5,
  habits: [row()],
  celebrate: null,
  ...over,
});

const TWO_RETURNS = row({
  earned: [
    { kind: 'week', earned_on: '2026-09-07' },
    { kind: 'return', earned_on: '2026-10-02' },
    { kind: 'return', earned_on: '2026-11-08' },
  ],
});

function serve(answer: Handler, habits: unknown[] = []) {
  return stubServer({
    'POST /v1/achievements/keep': answer,
    'GET /v1/settings': () => json(settings()),
    'GET /v1/habits': () => json(habits),
    'GET /v1/habit-logs': () => json({ logs: [] }),
    'GET /v1/goals': () => json(goals()),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
  });
}

const settle = (): Promise<void> => act(() => new Promise<void>((done) => setTimeout(done, 150)));

async function openPage(): Promise<void> {
  history.replaceState(null, '', '/habits/achievements');
  render(<App />);
  await screen.findByRole('heading', { level: 1, name: 'إنجازاتي' });
}

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  setDigits('latn');
});

afterEach(() => {
  cleanup();
  clearAccessToken();
  history.replaceState(null, '', '/');
  closeDb();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

describe('«إنجازاتي» in two columns', () => {
  it('puts «ما تحقق» and «أيام السماح» in one column, «لم يحن بعد» and «القادم» in the other', async () => {
    serve(() => json(out()));
    await openPage();
    const reached = await screen.findByRole('region', { name: 'ما تحقق' });
    const cols = reached.closest('.ach-cols') as HTMLElement;
    expect(cols).toBeTruthy();
    const [first, second] = Array.from(cols.children) as HTMLElement[];
    expect(within(first as HTMLElement).getByRole('region', { name: 'ما تحقق' })).toBeTruthy();
    expect(within(first as HTMLElement).getByRole('region', { name: 'أيام السماح' })).toBeTruthy();
    expect(within(second as HTMLElement).getByRole('region', { name: 'لم يحن بعد' })).toBeTruthy();
    expect(within(second as HTMLElement).getByRole('region', { name: 'القادم' })).toBeTruthy();
    // what is not reached yet is said with what is left, never with a question mark; the next milestone of a habit is
    // in «القادم» only, not in both
    const notYet = screen.getByRole('region', { name: 'لم يحن بعد' });
    expect(notYet.textContent).toContain('100 يوم متصل');
    expect(notYet.textContent).toContain('بقي 88 يوماً');
    expect(notYet.textContent).not.toContain('30 يوماً متصلاً');
    expect(notYet.textContent).not.toContain('؟');
    const next = screen.getByRole('region', { name: 'القادم' });
    expect(next.textContent).toContain('12 من 30');
    expect(within(next).getByRole('link', { name: /30 يوماً متصلاً/ }).getAttribute('href')).toBe('/habits/read');
  });

  it('shows two returns of one habit apart, each with its own day', async () => {
    serve(() => json(out({ habits: [TWO_RETURNS] })));
    await openPage();
    const reached = await screen.findByRole('region', { name: 'ما تحقق' });
    const returns = within(reached).getAllByText(/عودة بعد انقطاع/);
    expect(returns).toHaveLength(2);
    expect(reached.textContent).toContain('8 نوفمبر');
    expect(reached.textContent).toContain('2 أكتوبر');
  });

  it('lists the newest six and «عرض الأقدم» shows the rest', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ kind: 'return' as const, earned_on: `2026-10-${String(10 + i).padStart(2, '0')}` }));
    serve(() => json(out({ habits: [row({ earned: many })] })));
    await openPage();
    const reached = await screen.findByRole('region', { name: 'ما تحقق' });
    expect(within(reached).getAllByRole('listitem')).toHaveLength(6);
    fireEvent.click(within(reached).getByRole('button', { name: 'عرض الأقدم (2)' }));
    expect(within(reached).getAllByRole('listitem')).toHaveLength(8);
    expect(within(reached).queryByRole('button', { name: /عرض الأقدم/ })).toBeNull();
  });

  it('with no grace days the grace card says so and no sentence promises any', async () => {
    serve(() => json(out({ grace_per_month: 0, habits: [row({ grace_left: 0 })] })));
    await openPage();
    const grace = await screen.findByRole('region', { name: 'أيام السماح' });
    expect(grace.textContent).toContain('بلا أيام سماح');
    expect(grace.textContent).toContain('أي يوم يفوت يقطع السلسلة');
    expect(document.body.textContent).not.toContain('يوما سماح');
    expect(document.body.textContent).not.toContain('يومان كل شهر');
  });

  it('with two grace days a month shows the used one with its habit, and the rest day from the settings', async () => {
    serve(() => json(out({ rest_weekday: 6, habits: [row({ grace_used: ['2026-11-09'], grace_left: 1 })] })));
    await openPage();
    const grace = await screen.findByRole('region', { name: 'أيام السماح' });
    expect(grace.textContent).toContain('يومان كل شهر');
    expect(grace.textContent).toContain('القراءة');
    expect(grace.textContent).toContain('9 نوفمبر');
    expect(grace.textContent).toContain('يوم الراحة: السبت');
  });

  it('says a grace day used yesterday once, in the page note', async () => {
    serve(() => json(out({ habits: [row({ grace_used: ['2026-11-09'], grace_left: 1 })] })));
    await openPage();
    await screen.findByText('استُعمل يوم سماح لـ«القراءة»، والسلسلة محفوظة');
    cleanup();
    await openPage();
    await screen.findByRole('region', { name: 'أيام السماح' });
    await settle();
    expect(screen.queryByText('استُعمل يوم سماح لـ«القراءة»، والسلسلة محفوظة')).toBeNull();
  });

  it('the celebration card is titled by the milestone, closes with a named button, and offers writing the reason', async () => {
    const celebrate = { code: 'read', title_ar: 'القراءة', kind: 'week' as const, earned_on: '2026-11-09' };
    serve(() => json(out({ celebrate })), [habitOut('read', 'القراءة', { identity_text: null })]);
    await openPage();
    const card = await screen.findByRole('region', { name: '7 أيام متصلة' });
    expect(within(card).getByRole('status').textContent).toContain('7 أيام متصلة في «القراءة»');
    await waitFor(() => expect(within(card).getByRole('link', { name: 'كتابة السبب' }).getAttribute('href')).toBe('/habits/read/edit'));
    // on the achievements page itself there is no link to it
    expect(within(card).queryByRole('link', { name: 'عرض الإنجازات' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'إغلاق بطاقة «7 أيام متصلة»' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '7 أيام متصلة' })).toBeNull());
  });

  it('the celebration card shows the habit’s own reason when it has one', async () => {
    const celebrate = { code: 'read', title_ar: 'القراءة', kind: 'week' as const, earned_on: '2026-11-09' };
    serve(() => json(out({ celebrate })), [habitOut('read', 'القراءة', { identity_text: 'قارئ كل يوم' })]);
    await openPage();
    const card = await screen.findByRole('region', { name: '7 أيام متصلة' });
    await waitFor(() => expect(card.textContent).toContain('قارئ كل يوم'));
    expect(within(card).queryByRole('link', { name: 'كتابة السبب' })).toBeNull();
  });
});

describe('the kept streak card of a habit', () => {
  it('lists two returns of the habit apart', async () => {
    serve(() => json(out({ habits: [TWO_RETURNS] })));
    render(<HabitAchievementsCard code="read" />);
    const card = await screen.findByRole('region', { name: 'الإنجاز' });
    const list = await within(card).findByRole('list', { name: 'معالم هذه العادة' });
    expect(within(list).getAllByText(/عودة بعد انقطاع/)).toHaveLength(2);
  });

  it('with one grace day a month says it in the singular', async () => {
    serve(() => json(out({ grace_per_month: 1, habits: [row({ grace_left: 1 })] })));
    render(<HabitAchievementsCard code="read" />);
    const card = await screen.findByRole('region', { name: 'الإنجاز' });
    await waitFor(() => expect(card.textContent).toContain('يوم السماح هذا الشهر: لم يُستعمل'));
    expect(card.textContent).toContain('1 من 1');
    expect(card.textContent).not.toContain('يوما السماح');
  });
});
