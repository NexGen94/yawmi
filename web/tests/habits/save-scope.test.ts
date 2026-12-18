// @vitest-environment happy-dom
// SEC-7 R1a: `saveHabit` sends two requests (the habit, then its average indicator). Each goes through the
// default `scopedFetch`, which is safe for one request but not for a chain: between request 1 and request 2
// the person can change in this tab (a pairing, a confirmed switch), and request 2 would go out with B's
// token carrying A's habit code and target. The ticket taken at the start of the action decides.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { emptyForm, fromHabit, withType, type HabitForm } from '../../src/habits/form';
import { FAILED_MESSAGE, saveHabit, setHabitGoal } from '../../src/habits/save';
import type { HabitOut } from '../../src/habits/types';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { freshDevice, becomeB } from '../helpers/scope-fixtures';
import { habit } from '../helpers/today-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const TODAY = '2026-11-10';
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Sent {
  method: string;
  path: string;
  auth: string | null;
}
let sent: Sent[];
let hold: { release: (res: Response) => void } | null;

/** Answers by `METHOD path`; one route can be held until the test releases it. */
function serve(answers: Record<string, () => Response>, held?: string): void {
  hold = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const path = new URL(request.url, 'http://localhost').pathname;
      const key = `${request.method} ${path}`;
      const auth = new Headers(init?.headers).get('Authorization') ?? request.headers.get('Authorization');
      sent.push({ method: request.method, path, auth });
      if (key === held) return new Promise<Response>((resolve) => (hold = { release: resolve }));
      const answer = answers[key];
      return answer ? answer() : json({ detail: 'not found' }, 404);
    }),
  );
}
const requests = (): string[] => sent.map((s) => `${s.method} ${s.path}`);
const stored = (over: Partial<HabitOut> = {}): HabitOut =>
  habit('u_1', 'قراءة', { created_by: 'user', kind: 'duration', unit: 'min', target_per_period: 20, ...over });
const average = (): HabitForm =>
  withType({ ...emptyForm(TODAY), title_ar: 'الخطوات', kind: 'duration', unit: 'min', target_per_period: 8000 }, 'average');
const FAILED = { ok: false, kind: 'failed' };

beforeEach(() => {
  freshDevice();
  clearAccessToken();
  sent = [];
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-10T09:00:00Z'));
});
afterEach(() => {
  clearAccessToken();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Lets the held request be reached, runs `change`, then answers it. */
async function holdThen(saving: Promise<unknown>, change: () => void, answer: Response): Promise<void> {
  await vi.waitFor(() => expect(hold).not.toBeNull());
  change();
  hold?.release(answer);
  await saving;
}

describe('a habit save whose person changes between its two requests', () => {
  it('a switch in this tab after the POST sends no indicator under B, and the save says it failed', async () => {
    serve({ 'PUT /v1/indicators/habit/u_steps': () => json({}) }, 'POST /v1/habits');
    const saving = saveHabit(average());
    let result: unknown;
    await holdThen(saving.then((r) => (result = r)), becomeB, json(stored({ code: 'u_steps' }), 201));

    expect(requests()).toEqual(['POST /v1/habits']);
    expect(result).toEqual(FAILED);
  });

  it('a switch in this tab after the PATCH of a habit that stops being an average sends no DELETE under B', async () => {
    const original = stored({ kind: 'count', unit: '', target_per_period: 8000 });
    serve({ 'DELETE /v1/indicators/habit/u_1': () => new Response(null, { status: 204 }) }, 'PATCH /v1/habits/u_1');
    const saving = saveHabit({ ...fromHabit(original), title_ar: 'خطوات', measure: 'target' }, original, { hadAverage: true });
    let result: unknown;
    await holdThen(saving.then((r) => (result = r)), becomeB, json({ ...original, title_ar: 'خطوات' }));

    expect(requests()).toEqual(['PATCH /v1/habits/u_1']);
    expect(result).toEqual(FAILED);
  });

  it('a change written by another tab after the POST sends no indicator, and the save says it failed', async () => {
    serve({ 'PUT /v1/indicators/habit/u_steps': () => json({}) }, 'POST /v1/habits');
    const saving = saveHabit(average());
    let result: unknown;
    await holdThen(
      saving.then((r) => (result = r)),
      () => localStorage.setItem('yawmi.user', USER_B),
      json(stored({ code: 'u_steps' }), 201),
    );

    expect(requests()).toEqual(['POST /v1/habits']);
    expect(result).toEqual(FAILED);
  });

  it("a refresh that names B during the POST is not replayed, and the save says it failed with no rejection", async () => {
    let posts = 0;
    serve({
      'POST /v1/habits': () => (++posts === 1 ? json({ detail: 'expired' }, 401) : json(stored({ code: 'u_steps' }), 201)),
      'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_B) }),
      'PUT /v1/indicators/habit/u_steps': () => json({}),
    });

    const result = await saveHabit(average());

    expect(result).toEqual(FAILED);
    expect(requests().filter((r) => r === 'POST /v1/habits')).toHaveLength(1);
    expect(requests().some((r) => r.startsWith('PUT'))).toBe(false);
  });

  it("control: with A in force both requests go out under A's token, and the save is ok", async () => {
    serve({
      'POST /v1/habits': () => json(stored({ code: 'u_steps' }), 201),
      'PUT /v1/indicators/habit/u_steps': () => json({}),
    });

    const result = await saveHabit(average());

    expect(result).toMatchObject({ ok: true });
    expect(requests()).toEqual(['POST /v1/habits', 'PUT /v1/indicators/habit/u_steps']);
    expect(sent.every((s) => s.auth === `Bearer ${tokenFor(USER_A)}`)).toBe(true);
  });
});

// SEC-7 (security review of V3-08): linking a habit to a goal is two requests too, the goal's draft
// (`POST /v1/goals/{ref}/to-habit`) and then the PATCH of the habit. The person is decided once, at the start.
describe('a goal link whose person changes between the draft and the PATCH', () => {
  const draft = (): Response =>
    json({ goal_ref: 'ms-7', outcome: 'G-00000007', ac_ref: null, title_ar: 'قراءة', kind: 'duration', unit: 'min', target_per_period: 20, period: 'week' });

  it('a switch in this tab after the draft sends no PATCH under B, and the link says it failed', async () => {
    serve({ 'PATCH /v1/habits/u_1': () => json(stored({ goal_ref: 'ms-7' })) }, 'POST /v1/goals/ms-7/to-habit');
    let result: unknown;
    await holdThen(setHabitGoal('u_1', 'ms-7').then((r) => (result = r)), becomeB, draft());

    expect(requests()).toEqual(['POST /v1/goals/ms-7/to-habit']);
    expect(result).toBe(FAILED_MESSAGE);
  });

  // This one passes without the ticket too: the PATCH goes through the default `scopedFetch`, whose
  // `mayAct()` already reads the other tab's write and sends nothing. It stays as the other-tab case.
  it('a change written by another tab after the draft sends no PATCH', async () => {
    serve({ 'PATCH /v1/habits/u_1': () => json(stored({ goal_ref: 'ms-7' })) }, 'POST /v1/goals/ms-7/to-habit');
    let result: unknown;
    await holdThen(
      setHabitGoal('u_1', 'ms-7').then((r) => (result = r)),
      () => localStorage.setItem('yawmi.user', USER_B),
      draft(),
    );

    expect(requests()).toEqual(['POST /v1/goals/ms-7/to-habit']);
    expect(result).toBe(FAILED_MESSAGE);
  });

  it('a refresh that names B during the draft is not replayed, sends no PATCH, and the link says it failed', async () => {
    let drafts = 0;
    serve({
      'POST /v1/goals/ms-7/to-habit': () => (++drafts === 1 ? json({ detail: 'expired' }, 401) : draft()),
      'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_B) }),
      'PATCH /v1/habits/u_1': () => json(stored({ goal_ref: 'ms-7' })),
    });

    const result = await setHabitGoal('u_1', 'ms-7');

    expect(result).toBe(FAILED_MESSAGE);
    expect(requests().filter((r) => r === 'POST /v1/goals/ms-7/to-habit')).toHaveLength(1);
    expect(requests().some((r) => r.startsWith('PATCH'))).toBe(false);
  });

  it('a switch in this tab while the PATCH is out says the link failed, not that it was saved', async () => {
    serve({ 'POST /v1/goals/ms-7/to-habit': draft }, 'PATCH /v1/habits/u_1');
    let result: unknown;
    await holdThen(setHabitGoal('u_1', 'ms-7').then((r) => (result = r)), becomeB, json(stored({ goal_ref: 'ms-7' })));

    expect(requests()).toEqual(['POST /v1/goals/ms-7/to-habit', 'PATCH /v1/habits/u_1']);
    expect(sent.every((s) => s.auth === `Bearer ${tokenFor(USER_A)}`)).toBe(true);
    expect(result).toBe(FAILED_MESSAGE);
  });

  it("control: with A in force the draft and the PATCH go out under A's token, and the link is saved", async () => {
    serve({
      'POST /v1/goals/ms-7/to-habit': draft,
      'PATCH /v1/habits/u_1': () => json(stored({ goal_ref: 'ms-7' })),
    });

    const result = await setHabitGoal('u_1', 'ms-7');

    expect(result).toBe('');
    expect(requests()).toEqual(['POST /v1/goals/ms-7/to-habit', 'PATCH /v1/habits/u_1']);
    expect(sent.every((s) => s.auth === `Bearer ${tokenFor(USER_A)}`)).toBe(true);
  });
});
