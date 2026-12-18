// @vitest-environment happy-dom
// SEC-7 (the goal page's «تحت هذا الهدف»): linking a habit offers «تراجع», which reads the habit's link now
// (`GET /v1/habits`) and then PATCHes the old link back. Both belong to the person who made the link: after a
// change of person in this tab (a pairing, a confirmed switch: no `held`), B's habit of the same code is never
// read for it nor written.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken } from '../../src/api/auth';
import { FAILED_MESSAGE } from '../../src/goals/edits';
import GoalDetailPage from '../../src/pages/goals/detail';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { endScope } from '../../src/sync/scope';
import { HABITS, type Server, serve } from '../helpers/goal-detail-fixtures';
import { NOON_RIYADH } from '../helpers/goals-fixtures';
import { becomeB } from '../helpers/scope-fixtures';
import { A_AUTH, type Hold, holdOnce, type Sent, sentOf, settle, startAsA } from '../helpers/scope-switch';
import { habit } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const MIND = habit('calm', 'التأمل', { outcome: 'G-00000002' });

let server: Server;
let sent: Sent[];
/** The next request to this `METHOD path` waits until the test releases it. */
let holdNext: string | null;
let hold: Hold<void>;

beforeEach(() => {
  startAsA();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  sent = [];
  holdNext = null;
  hold = holdOnce();
  const inner = vi.fn();
  server = serve(inner, { habits: [...HABITS, MIND] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const { request, sent: one } = sentOf(input, init);
      sent.push(one);
      if (`${one.method} ${one.path}` === holdNext) {
        holdNext = null;
        await hold.wait();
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
const patches = (): Sent[] => sent.filter((s) => s.method === 'PATCH');

/** Opens the big goal and «ربط عادة قائمة» with «التأمل» (under another big goal) picked; returns the dialog. */
async function pickCalm(): Promise<HTMLElement> {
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
  return dialog;
}
const linkButton = (dialog: HTMLElement): HTMLElement => within(dialog).getByRole('button', { name: 'ربط' });

/** Links «التأمل» to the big goal, and returns the toast's «تراجع». */
async function linkCalm(): Promise<HTMLElement> {
  fireEvent.click(linkButton(await pickCalm()));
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
    await settle();

    expect(patches()).toEqual([{ method: 'PATCH', path: '/v1/habits/calm', auth: A_AUTH }]);
    expect(server.called('PATCH', '/v1/habits/calm')).toHaveLength(1);
    // A's note does not stay on B's page
    expect(screen.queryByText(/نُقلت العادة إلى هذا الهدف/)).toBeNull();
  });

  // `currentLink` goes through `send`, which checks its own ticket when the reply comes and throws: no PATCH goes out
  // either way. What the page's ticket adds is that B is shown nothing of it, neither the note nor the failure.
  it('a switch in this tab while «تراجع» reads the link sends no PATCH under B, and says nothing to B', async () => {
    const undo = await linkCalm();
    holdNext = 'GET /v1/habits';
    fireEvent.click(undo);
    await vi.waitFor(() => expect(hold.reached()).toBe(true));
    becomeB();
    hold.release();
    await settle();

    expect(patches()).toEqual([{ method: 'PATCH', path: '/v1/habits/calm', auth: A_AUTH }]);
    expect(screen.queryByText(/نُقلت العادة إلى هذا الهدف/)).toBeNull();
    expect(screen.queryByText(FAILED_MESSAGE)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a switch while «ربط عادة قائمة» is open sends no link under B (the habit picked is A\'s)', async () => {
    const dialog = await pickCalm();
    becomeB();
    fireEvent.click(linkButton(dialog));
    await settle();

    expect(patches()).toEqual([]);
    expect(screen.queryByText(/نُقلت العادة إلى هذا الهدف/)).toBeNull();
  });

  it('a switch in this tab while the link is out: B is told nothing of it, and the dialog goes', async () => {
    const dialog = await pickCalm();
    holdNext = 'PATCH /v1/habits/calm';
    fireEvent.click(linkButton(dialog));
    await vi.waitFor(() => expect(hold.reached()).toBe(true));
    becomeB();
    hold.release();
    await settle();

    expect(patches()).toEqual([{ method: 'PATCH', path: '/v1/habits/calm', auth: A_AUTH }]);
    expect(screen.queryByText(FAILED_MESSAGE)).toBeNull();
    expect(screen.queryByText(/نُقلت العادة إلى هذا الهدف/)).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'ربط عادة قائمة' })).toBeNull();
  });

  it('a switch in this tab closes «ربط عادة قائمة» (the habits it lists are A\'s)', async () => {
    await pickCalm();
    becomeB();
    await settle();

    expect(screen.queryByRole('dialog', { name: 'ربط عادة قائمة' })).toBeNull();
    expect(patches()).toEqual([]);
  });

  it('a held page (the session ended) keeps the dialog, says the link was not made, and sends nothing', async () => {
    const dialog = await pickCalm();
    endScope();
    fireEvent.click(linkButton(dialog));
    await settle();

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
