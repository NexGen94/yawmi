// @vitest-environment happy-dom
// SEC-5 round 6 (isolation review of 9e4ca9f, MUST): every write of the typed API client goes out for the
// person in force when it is sent, or not at all. A page that is held (its session ended in this tab, or
// another tab moved the person) has already cleared its token; sending from it would refresh, get the NEXT
// person's token from the shared cookie, and put the page's typed content under that account. The writers
// of habits, indicators, focus plans, goal tasks and the AI calls reach the client without a `fetch` of
// their own, so the client's default does it once for all of them. A refusal arrives as a reply the writers
// already handle (their failure text), never as a throw they would pass on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { api } from '../../src/api/client';
import { callAi, unwrapAi } from '../../src/ai/useAi';
import { setHabitActive } from '../../src/habits/save';
import { requestDraft } from '../../src/habits/draft';
import { putIndicator } from '../../src/indicators/data';
import { createPlan } from '../../src/pages/focus/plans';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { json, stubServer, type Handler } from '../helpers/ai-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

beforeEach(() => {
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});

afterEach(() => {
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

const INDICATOR = {
  subject_kind: 'habit',
  subject_ref: 'read',
  source: 'habit_logs',
  measure: 'avg_7d',
  target: 3,
  period: 'day',
  display: 'number',
} as const;
const PLAN = { title: 'خطة', minutes: 25 } as never;

/** The shared cookie is B's: any refresh hands out B's token. */
const cookieOfB: Record<string, Handler> = { 'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_B) }) };

const ROUTES: Record<string, Handler> = {
  'PUT /v1/indicators/habit/read': () => json(INDICATOR),
  'POST /v1/focus/plans': () => json({ id: 'p1' }),
  'POST /v1/goals/read/to-habit': () => json({ title: 'x' }),
  'PATCH /v1/habits/read': () => json({ code: 'read' }),
  'POST /v1/insights/deeper': () => json({ lines: [] }),
};

const writes = (s: ReturnType<typeof stubServer>) => s.calls.filter((c) => c.method !== 'GET' && !c.path.startsWith('/v1/auth/'));
const refreshes = (s: ReturnType<typeof stubServer>) => s.of('POST', '/v1/auth/refresh').length;

/** Every writer that reaches the client with no `fetch` of its own, and what each returns for a refusal. */
async function tryEveryWriter(): Promise<unknown[]> {
  return [
    await putIndicator(INDICATOR),
    await createPlan(PLAN),
    await requestDraft('read'),
    await setHabitActive('read', false),
    await callAi(() => api.POST('/v1/insights/deeper', { body: { day: '2026-11-10' } }).then(unwrapAi)),
  ];
}

describe('a write sent from a page that no longer belongs to the person in force', () => {
  it('a held page (its own session ended) sends nothing and asks no refresh; every writer says it failed', async () => {
    const s = stubServer({ ...ROUTES, ...cookieOfB });
    endScope(); // this tab's own session ended: the page on screen is held
    clearAccessToken();

    const results = await tryEveryWriter();

    expect(writes(s)).toEqual([]);
    expect(refreshes(s)).toBe(0);
    expect(results[0]).toBe(false);
    expect(results[1]).toMatchObject({ ok: false });
    expect(results[2]).toEqual({ ok: false });
    expect(results[3]).toBe('تعذّر الحفظ؛ يمكن المحاولة ثانية');
    expect(results[4]).toMatchObject({ kind: 'unavailable' });
  });

  it("a stale tab (A in memory, another tab stored B, no event arrived) sends nothing under B's account", async () => {
    const s = stubServer({ ...ROUTES, ...cookieOfB });
    localStorage.setItem('yawmi.user', USER_B);

    const results = await tryEveryWriter();

    expect(writes(s)).toEqual([]);
    expect(results[0]).toBe(false);
    expect(results[4]).toMatchObject({ kind: 'unavailable' });
  });

  it("a 401 whose refresh brings another person's token is not replayed: the write is sent once, under A's token only", async () => {
    let first = true;
    const s = stubServer({
      ...cookieOfB,
      'PUT /v1/indicators/habit/read': () => {
        if (!first) return json(INDICATOR);
        first = false;
        return json({ detail: 'expired' }, 401);
      },
    });

    expect(await putIndicator(INDICATOR)).toBe(false);

    expect(s.of('PUT', '/v1/indicators/habit/read')).toHaveLength(1);
    expect(refreshes(s)).toBe(1);
  });

  it("control: with A still in force the write goes out, and a 401 whose refresh brings A's token is replayed", async () => {
    let first = true;
    const s = stubServer({
      'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_A) }),
      'PUT /v1/indicators/habit/read': () => {
        if (!first) return json(INDICATOR);
        first = false;
        return json({ detail: 'expired' }, 401);
      },
    });

    expect(await putIndicator(INDICATOR)).toBe(true);

    expect(s.of('PUT', '/v1/indicators/habit/read')).toHaveLength(2);
  });

  it('a read is not held back: it still goes out for whoever is in force', async () => {
    const s = stubServer({ 'GET /v1/indicators': () => json({ items: [] }) });
    endScope();

    const result = await api.GET('/v1/indicators');

    expect(result.response.ok).toBe(true);
    expect(s.of('GET', '/v1/indicators')).toHaveLength(1);
  });
});
