// @vitest-environment happy-dom
// SEC-7 for the due report's milestone edit: it is three requests that make one action (the log read before the edit,
// the PATCH, the log read after it to find the change «تراجع» gives back). A change of person in this tab between
// them must not send A's PATCH under B: `send` refuses a reply that comes back after a switch, and the edit used to
// swallow that refusal of the first read and go on to PATCH with a new, fresh scope. The ticket taken at the start of
// the action decides (as `saveHabit`, tests/habits/save-scope.test.ts).
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { EditError, editLogged } from '../../src/goals/edits';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { becomeB, freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const PAGE = 'm-1';
const MILESTONE = { page_id: PAGE, title: 'فحص', outcome_code: 'O1', due_date: '2026-11-20', done: true, cycle_no: 1 };
const change = (id: string, new_value: unknown) => ({
  id,
  at: '2026-11-10T09:00:00Z',
  field: 'done',
  new_value,
  old_value: false,
  note: '',
  target_id: PAGE,
  target_kind: 'milestone',
  undoable: true,
  undone_at: null,
});

interface Sent {
  key: string;
  auth: string | null;
}
let sent: Sent[];
let hold: { release: (res: Response) => void } | null;

/** Answers by `METHOD path` in turn (a list is used up one answer per request); the `held`-th request is held. */
function serve(answers: Record<string, (() => Response)[]>, held?: number): void {
  hold = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const key = `${request.method} ${new URL(request.url, 'http://localhost').pathname}`;
      const auth = new Headers(init?.headers).get('Authorization') ?? request.headers.get('Authorization');
      sent.push({ key, auth });
      const answer = answers[key]?.shift();
      const res = answer ? answer() : json({ detail: 'not found' }, 404);
      if (sent.length === held) return new Promise<Response>((resolve) => (hold = { release: () => resolve(res) }));
      return res;
    }),
  );
}
const requests = (): string[] => sent.map((s) => s.key);

/** Lets the held request be reached, runs `change`, then answers it. */
async function holdThen(change: () => void): Promise<void> {
  await vi.waitFor(() => expect(hold).not.toBeNull());
  change();
  hold?.release(new Response());
}

beforeEach(() => {
  freshDevice();
  clearAccessToken();
  sent = [];
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});
afterEach(() => {
  clearAccessToken();
  closeDb();
  vi.unstubAllGlobals();
});

const LOG = 'GET /v1/goal-changes';
const PATCH = `PATCH /v1/milestones/${PAGE}`;

describe('a due-report milestone edit whose person changes between its requests', () => {
  it('a switch in this tab while the log is read before the edit sends no PATCH under B, and the edit fails', async () => {
    serve({ [LOG]: [() => json({ items: [] })], [PATCH]: [() => json(MILESTONE)] }, 1);
    const editing = editLogged(PAGE, { done: true }, 'done', true);
    const settled = editing.catch((e: unknown) => e);
    await holdThen(becomeB);

    expect(await settled).toBeInstanceOf(EditError);
    expect(requests()).toEqual([LOG]);
    expect(sent.some((s) => s.auth === `Bearer ${tokenFor(USER_B)}`)).toBe(false);
  });

  it('a switch in this tab while the PATCH is out does not read the log under B, and the edit fails', async () => {
    serve({ [LOG]: [() => json({ items: [] }), () => json({ items: [change('c-1', true)] })], [PATCH]: [() => json(MILESTONE)] }, 2);
    const settled = editLogged(PAGE, { done: true }, 'done', true).catch((e: unknown) => e);
    await holdThen(becomeB);

    expect(await settled).toBeInstanceOf(EditError);
    expect(requests()).toEqual([LOG, PATCH]);
  });

  it('a switch while the change is looked up offers no «تراجع»: the change is not taken from a reading of B', async () => {
    serve({ [LOG]: [() => json({ items: [] }), () => json({ items: [change('c-1', true)] })], [PATCH]: [() => json(MILESTONE)] }, 3);
    const written = await editLogged(PAGE, { done: true }, 'done', true);
    const found = written.change;
    await holdThen(becomeB);

    expect(await found).toBeUndefined();
  });

  it('a log that cannot be read (not a switch) still lets the edit go out under A, with no «تراجع»', async () => {
    serve({ [LOG]: [() => json({ detail: 'down' }, 500)], [PATCH]: [() => json(MILESTONE)] });
    const written = await editLogged(PAGE, { done: true }, 'done', true);

    expect(written.milestone).toMatchObject({ page_id: PAGE });
    expect(written.change).toBeUndefined();
    expect(requests()).toEqual([LOG, PATCH]);
  });

  it("control: with A in force all three requests go out under A's token and the change is found", async () => {
    serve({ [LOG]: [() => json({ items: [change('c-0', false)] }), () => json({ items: [change('c-1', true), change('c-0', false)] })], [PATCH]: [() => json(MILESTONE)] });
    const written = await editLogged(PAGE, { done: true }, 'done', true);

    expect(await written.change).toMatchObject({ id: 'c-1' });
    expect(requests()).toEqual([LOG, PATCH, LOG]);
    expect(sent.every((s) => s.auth === `Bearer ${tokenFor(USER_A)}`)).toBe(true);
  });
});
