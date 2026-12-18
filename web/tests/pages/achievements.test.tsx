// @vitest-environment happy-dom
// V2-P9 «إنجازاتي» on /habits/achievements and the kept-streak card of a habit's detail. The page reads
// through `POST /v1/achievements/keep`, so what it shows is kept by the server. One calm celebration a day
// at most, never with celebrations switched off. Real IndexedDB for the device switch; the server is stubbed.
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import type { components } from '../../src/api/schema';
import { App } from '../../src/app';
import { setDigits } from '../../src/lib/format';
import { HabitAchievementsCard } from '../../src/pages/habits/achievements/HabitAchievementsCard';
import { setCelebrationsEnabled } from '../../src/settings/celebrations';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { consent, json, settings, stubServer, type Handler } from '../helpers/ai-fixtures';
import { goals } from '../helpers/goals-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';

type AchievementsOut = components['schemas']['AchievementsOut'];
type HabitAchievements = components['schemas']['HabitAchievementsOut'];

const TODAY = '2026-11-10';

const habitRow = (over: Partial<HabitAchievements> = {}): HabitAchievements => ({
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
  habits: [habitRow()],
  celebrate: null,
  ...over,
});

function serve(answer: Handler) {
  return stubServer({
    'POST /v1/achievements/keep': answer,
    'GET /v1/settings': () => json(settings()),
    'GET /v1/habits': () => json([]),
    'GET /v1/habit-logs': () => json({ logs: [] }),
    'GET /v1/goals': () => json(goals()),
    'GET /v1/ai/consent': () => json(consent({ granted: true })),
  });
}

/** Lets the device store answer (the celebration asks it after the page is drawn), so an absence is real. */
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

describe('«إنجازاتي»', () => {
  it('keeps the milestones due and shows what was reached, what comes next, the rest day and the grace days', async () => {
    const server = serve(() =>
      json(out({ habits: [habitRow({ grace_used: ['2026-11-03'], grace_left: 1 })] })),
    );
    await openPage();
    const earned = await screen.findByRole('region', { name: 'ما تحقق' });
    expect(earned.textContent).toContain('7 أيام متصلةالقراءة · ');
    expect(within(earned).getByText(/4 نوفمبر 2026/).getAttribute('datetime')).toBe('2026-11-04');
    // V3-08: the rest day and the grace days are their own card, «القادم» its own
    const grace = screen.getByRole('region', { name: 'أيام السماح' });
    expect(grace.textContent).toContain('يوم الراحة: الجمعة لعادة كل يوم.');
    expect(grace.textContent).toContain('السماح يحفظ السلسلة');
    expect(grace.textContent).toContain('استُعمل 3 نوفمبر');
    const next = screen.getByRole('region', { name: 'القادم' });
    expect(next.textContent).toContain('30 يوماً متصلاً');
    expect(next.textContent).toContain('12 من 30');
    const meter = within(next).getByRole('meter');
    expect(meter.getAttribute('max')).toBe('30');
    expect(meter.getAttribute('value')).toBe('12');
    // read through the keep: the page never reads without keeping
    expect(server.of('POST', '/v1/achievements/keep')).toHaveLength(1);
  });

  it('without milestones says so plainly, with the first one to aim for', async () => {
    serve(() => json(out({ habits: [habitRow({ earned: [], streak: 3, upcoming: { kind: 'week', have: 3, need: 7 } })] })));
    await openPage();
    const earned = await screen.findByRole('region', { name: 'ما تحقق' });
    expect(earned.textContent).toContain('لا معالم بعد. أول معلم عند 7 أيام متصلة في أي عادة.');
  });

  it('with no habit at all, the empty state offers a new habit', async () => {
    serve(() => json(out({ habits: [] })));
    await openPage();
    await screen.findByText('لا معالم بعد. أول معلم عند 7 أيام متصلة في أي عادة.');
    expect(screen.getByRole('link', { name: 'عادة جديدة' }).getAttribute('href')).toBe('/habits/new');
  });

  it('a failed read offers «إعادة المحاولة», and the retry reads again', async () => {
    let fail = true;
    serve(() => (fail ? json({ detail: 'خطأ' }, 500) : json(out())));
    await openPage();
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByRole('region', { name: 'ما تحقق' })).toBeTruthy();
  });

  it('a milestone reached yesterday is celebrated once a day on this device, calmly', async () => {
    const celebrate = { code: 'read', title_ar: 'القراءة', kind: 'week' as const, earned_on: '2026-11-09' };
    serve(() => json(out({ celebrate })));
    await openPage();
    const card = await screen.findByRole('region', { name: '7 أيام متصلة' });
    expect(card.textContent).toContain('7 أيام متصلة في «القراءة»');
    expect(card.textContent).not.toContain('!');
    expect(card.getAttribute('role')).toBeNull();
    expect(within(card).getByRole('status').textContent).toContain('7 أيام متصلة في «القراءة»');
    // closable, never a modal: «متابعة» puts it away, and the milestone stays in the list
    fireEvent.click(within(card).getByRole('button', { name: 'متابعة' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '7 أيام متصلة' })).toBeNull());
    expect(screen.getByRole('region', { name: 'ما تحقق' })).toBeTruthy();
    cleanup();
    await openPage();
    await screen.findByRole('region', { name: 'ما تحقق' });
    await settle();
    expect(screen.queryByRole('region', { name: '7 أيام متصلة' })).toBeNull();
  });

  it('no celebration while celebrations are switched off, and the milestone stays listed', async () => {
    await setCelebrationsEnabled(false);
    const celebrate = { code: 'read', title_ar: 'القراءة', kind: 'week' as const, earned_on: '2026-11-09' };
    serve(() => json(out({ celebrate, habits: [habitRow({ earned: [{ kind: 'week', earned_on: '2026-11-09' }] })] })));
    await openPage();
    const earned = await screen.findByRole('region', { name: 'ما تحقق' });
    expect(earned.textContent).toContain('7 أيام متصلةالقراءة · ');
    await settle();
    expect(screen.queryByRole('region', { name: '7 أيام متصلة' })).toBeNull();
  });

  it('no celebration when the server names none', async () => {
    serve(() => json(out()));
    await openPage();
    await screen.findByRole('region', { name: 'ما تحقق' });
    expect(screen.queryByRole('region', { name: '7 أيام متصلة' })).toBeNull();
  });
});

describe('the kept streak in a habit detail', () => {
  it('shows the streak, the rest day, the grace days, its milestones and the next one, read through the keep', async () => {
    const server = serve(() => json(out({ habits: [habitRow({ grace_used: ['2026-11-03', '2026-11-06'], grace_left: 0 })] })));
    render(<HabitAchievementsCard code="read" />);
    const card = await screen.findByRole('region', { name: 'الإنجاز' });
    await waitFor(() => expect(card.textContent).toContain('12 يوماً متصلاً'));
    expect(card.textContent).toContain('يوم الراحة: الجمعة');
    expect(card.textContent).toContain('أيام السماح المتبقية هذا الشهر0 من 2');
    expect(card.textContent).toContain('استُعمل يوما السماح هذا الشهر (3 نوفمبر و6 نوفمبر)، ولم يبق منهما شيء');
    expect(within(card).getByRole('list', { name: 'معالم هذه العادة' }).textContent).toContain('7 أيام متصلة');
    expect(card.textContent).toContain('القادم: 30 يوماً متصلاً · 12 من 30');
    expect(within(card).getByRole('link', { name: 'إنجازاتي' }).getAttribute('href')).toBe('/habits/achievements');
    expect(server.of('POST', '/v1/achievements/keep')).toHaveLength(1);
  });

  it('a weekly habit counts its streak in weeks and has no grace days', async () => {
    serve(() =>
      json(out({ habits: [habitRow({ unit: 'week', streak: 3, best: null, grace_used: [], grace_left: null, earned: [], upcoming: { kind: 'week', have: 3, need: 4 } })] })),
    );
    render(<HabitAchievementsCard code="read" />);
    const card = await screen.findByRole('region', { name: 'الإنجاز' });
    await waitFor(() => expect(card.textContent).toContain('3 أسابيع متصلة'));
    expect(card.textContent).not.toContain('السماح');
    expect(card.textContent).not.toContain('يوم الراحة');
    expect(card.textContent).toContain('القادم: 4 أسابيع متصلة · 3 من 4');
  });

  it('an abstain habit counts clean days and has no rest day (rest does not apply to it)', async () => {
    serve(() => json(out({ habits: [habitRow({ streak: 5, earned: [], upcoming: { kind: 'week', have: 5, need: 7 } })] })));
    render(<HabitAchievementsCard code="read" abstain />);
    const card = await screen.findByRole('region', { name: 'الإنجاز' });
    await waitFor(() => expect(card.textContent).toContain('الأيام النظيفة المتصلة'));
    expect(card.textContent).not.toContain('يوم الراحة');
  });

  it('a habit whose schedule names its days has no rest day (rest is for an every-day schedule only)', async () => {
    serve(() => json(out()));
    render(<HabitAchievementsCard code="read" rest={false} />);
    const card = await screen.findByRole('region', { name: 'الإنجاز' });
    await waitFor(() => expect(card.textContent).toContain('12 يوماً متصلاً'));
    expect(card.textContent).not.toContain('يوم الراحة');
  });

  it('a failed read keeps the rest of the page and offers «إعادة المحاولة»', async () => {
    serve(() => json({ detail: 'خطأ' }, 500));
    render(<HabitAchievementsCard code="read" />);
    expect(await screen.findByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('تعذّر تحميل السلسلة');
  });
});
