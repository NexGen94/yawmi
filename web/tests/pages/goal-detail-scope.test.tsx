// @vitest-environment happy-dom
// SEC-7 (the goal page's «تحت هذا الهدف»): linking a habit offers «تراجع», which reads the habit's link now
// (`GET /v1/habits`) and then PATCHes the old link back. Both belong to the person who made the link: after a
// change of person in this tab (a pairing, a confirmed switch: no `held`), B's habit of the same code is never
// read for it nor written.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import GoalDetailPage from '../../src/pages/goals/detail';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { FAILED_MESSAGE } from '../../src/goals/edits';
import { endScope, setCurrentUser } from '../../src/sync/scope';
import { HABITS, type Server, serve } from '../helpers/goal-detail-fixtures';
import { NOON_RIYADH } from '../helpers/goals-fixtures';
import { becomeB, freshDevice } from '../helpers/scope-fixtures';
import { habit } from '../helpers/today-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const A_AUTH = `Bearer ${tokenFor(USER_A)}`;
const MIND = habit('calm', 'التأمل', { outcome: 'G-00000002' });

let server: Server;
let sent: { method: string; path: string; auth: string | null }[];
/** The next request to this `METHOD path` waits until the test releases it. */
let holdNext: string | null;
let hold: { release: () => void } | null;

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  sent = [];
  holdNext = null;
  hold = null;
  const inner = vi.fn();
  server = serve(inner, { habits: [...HABITS, MIND] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const path = new URL(request.url).pathname;
      const auth = new Headers(init?.headers).get('Authorization') ?? request.headers.get('Authorization');
      sent.push({ method: request.method, path, auth });
      if (`${request.method} ${path}` === holdNext) {
        holdNext = null;
        await new Promise<void>((resolve) => (hold = { release: resolve }));
      }
      return inner(request) as Promise<Response>;
    }),
  );
});
afterEach(async () => {
  clearAccessToken();
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const under = (): HTMLElement => screen.getByRole('region', { name: 'تحت هذا الهدف' });
const patches = (): { method: string; path: string; auth: string | null }[] => sent.filter((s) => s.method === 'PATCH');

/** Opens the big goal, links «التأمل» (under another big goal) to it, and returns the toast's «تراجع». */
async function linkCalm(): Promise<HTMLElement> {
  history.replaceState(null, '', '/goals/G-00000001');
  render(
    <LocationProvider>
      <GoalDetailPage params={{ ref: 'G-00000001' }} />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: /الصحة الجسدية/ });
  fireEvent.click(within(under()).getByRole('button', { name: 'إضافة' }));
  fireEvent.click(screen.getByRole('button', { name: 'ربط عادة قائمة' }));
  const dialog = await screen.findByRole('dialog', { name: 'ربط عادة قائمة' });
  fireEvent.click(await within(dialog).findByRole('radio', { name: /التأمل/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'ربط' }));
  await screen.findByText(/نُقلت العادة إلى هذا الهدف/);
  return screen.getByRole('button', { name: 'تراجع' });
}

describe('«تراجع» of a habit link across a change of person', () => {
  it('a switch in this tab between the link and «تراجع» sends no PATCH under B, and the note goes', async () => {
    const undo = await linkCalm();
    becomeB();
    // the button is pressed as it stood (a click in the same tick as the switch)
    fireEvent.click(undo);
    // a read and a PATCH, had they gone out, would have been answered by now
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(patches()).toEqual([{ method: 'PATCH', path: '/v1/habits/calm', auth: A_AUTH }]);
    expect(server.called('PATCH', '/v1/habits/calm')).toHaveLength(1);
    // A's note does not stay on B's page
    expect(screen.queryByText(/نُقلت العادة إلى هذا الهدف/)).toBeNull();
  });

  // This one passes without the ticket too: `currentLink` goes through `send`, which checks its own ticket when
  // the reply comes and throws. It stays as the guard of the first await.
  it('a switch in this tab while «تراجع» reads the link sends no PATCH under B', async () => {
    const undo = await linkCalm();
    holdNext = 'GET /v1/habits';
    fireEvent.click(undo);
    await vi.waitFor(() => expect(hold).not.toBeNull());
    becomeB();
    hold?.release();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(patches()).toEqual([{ method: 'PATCH', path: '/v1/habits/calm', auth: A_AUTH }]);
  });

  it('a switch while «ربط عادة قائمة» is open sends no link under B (the habit picked is A\'s)', async () => {
    history.replaceState(null, '', '/goals/G-00000001');
    render(
      <LocationProvider>
        <GoalDetailPage params={{ ref: 'G-00000001' }} />
      </LocationProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: /الصحة الجسدية/ });
    fireEvent.click(within(under()).getByRole('button', { name: 'إضافة' }));
    fireEvent.click(screen.getByRole('button', { name: 'ربط عادة قائمة' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط عادة قائمة' });
    fireEvent.click(await within(dialog).findByRole('radio', { name: /التأمل/ }));
    becomeB();
    fireEvent.click(within(dialog).getByRole('button', { name: 'ربط' }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(patches()).toEqual([]);
    expect(screen.queryByText(/نُقلت العادة إلى هذا الهدف/)).toBeNull();
  });

  it('a held page (the session ended) keeps the dialog, says the link was not made, and sends nothing', async () => {
    history.replaceState(null, '', '/goals/G-00000001');
    render(
      <LocationProvider>
        <GoalDetailPage params={{ ref: 'G-00000001' }} />
      </LocationProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: /الصحة الجسدية/ });
    fireEvent.click(within(under()).getByRole('button', { name: 'إضافة' }));
    fireEvent.click(screen.getByRole('button', { name: 'ربط عادة قائمة' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط عادة قائمة' });
    fireEvent.click(await within(dialog).findByRole('radio', { name: /التأمل/ }));
    endScope();
    fireEvent.click(within(dialog).getByRole('button', { name: 'ربط' }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(patches()).toEqual([]);
    expect(screen.getByRole('dialog', { name: 'ربط عادة قائمة' })).toBeTruthy();
    expect(within(dialog).getByText(FAILED_MESSAGE)).toBeTruthy();
  });

  it('control: with A in force «تراجع» reads and PATCHes the old link back under A', async () => {
    fireEvent.click(await linkCalm());
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(patches().every((p) => p.auth === A_AUTH)).toBe(true);
    expect(server.called('PATCH', '/v1/habits/calm').map((c) => c.body)).toEqual([
      { outcome: 'G-00000001', goal_ref: null },
      { outcome: 'G-00000002', goal_ref: null },
    ]);
  });
});
