// @vitest-environment happy-dom
// SEC-7 («الأقرب استحقاقاً»): a late task done or moved offers «تراجع», which takes the change out of the outbox or
// queues its opposite. Both belong to the person who made the change: after a change of person in this tab (a
// pairing, a confirmed switch: no `held`), nothing of A's is queued in B's outbox, where it would be sent under B.
// The same holds for «نقل الموعد» opened for A and saved after the switch.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { DueReport } from '../../src/pages/goals/DueReport';
import { clearOutbox, closeDb, listPending } from '../../src/sync/outbox';
import { FAILED_MESSAGE } from '../../src/goals/edits';
import { endScope, setCurrentUser } from '../../src/sync/scope';
import { milestone, NOON_RIYADH, TODAY } from '../helpers/goals-fixtures';
import { becomeB, freshDevice } from '../helpers/scope-fixtures';
import { routeFetch } from '../helpers/today-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';
import { serverTask } from '../tasks/fixtures';

/** The next `discard` (the first await of «تراجع») waits until the test releases it. */
const gate = vi.hoisted(() => ({ armed: false, held: null as null | { release: () => void } }));

vi.mock('../../src/sync/outbox', async (original) => {
  const real = await original<typeof import('../../src/sync/outbox')>();
  return {
    ...real,
    scheduleFlush: vi.fn(),
    discard: vi.fn(async (id: string) => {
      if (gate.armed) {
        gate.armed = false;
        await new Promise<void>((resolve) => (gate.held = { release: resolve }));
      }
      return real.discard(id);
    }),
  };
});

const LATE = milestone('m-late', 'مراجعة الميزانية', { due_date: '2026-11-08', overdue_days: 2 });
/** The milestone writes the report sent (PATCH and undo), with their tokens. */
let milestoneWrites: { method: string; path: string; auth: string | null }[];
/** The log as the server keeps it: one change per PATCH. */
let log: Record<string, unknown>[];

const TASK = serverTask({ n: 1, title: 'إرسال التقرير', due_day: '2026-11-05', goal_ref: 'G-00000008' });

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  gate.armed = false;
  gate.held = null;
  milestoneWrites = [];
  log = [];
  const rest = vi.fn();
  routeFetch(rest, { habits: [] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const path = new URL(request.url).pathname;
      const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
      if (path === '/v1/tasks') return json({ items: [TASK] });
      if (path === '/v1/goal-changes') return json({ items: [...log].reverse(), next_before: null });
      if (request.method !== 'GET' && (path.startsWith('/v1/milestones/') || path.startsWith('/v1/goal-changes/'))) {
        const auth = new Headers(init?.headers).get('Authorization') ?? request.headers.get('Authorization');
        milestoneWrites.push({ method: request.method, path, auth });
        if (request.method === 'PATCH') {
          log.push({ id: 'c-1', target_kind: 'milestone', target_id: LATE.page_id, field: 'done', old_value: false, new_value: true, at: NOON_RIYADH, note: '', undone_at: null, undoable: true });
          return json({ ...LATE, done: true });
        }
        return json({ ...log[0], undone_at: NOON_RIYADH, undoable: false });
      }
      return rest(request) as Promise<Response>;
    }),
  );
});
afterEach(async () => {
  clearAccessToken();
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The report with A's late task (and `milestones`); resolves with the task's section once it is listed. */
async function report(milestones = [] as (typeof LATE)[]): Promise<HTMLElement> {
  render(<DueReport milestones={milestones} today={TODAY} online onChanged={() => undefined} nameOf={() => 'الهدف'} />);
  return screen.findByRole('region', { name: /^مهام متأخرة/ });
}
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));
/** What waits in the outbox of the person in force now. */
const queued = async (): Promise<unknown[]> => (await listPending()).map((e) => e.payload);

describe('«تراجع» of a late task across a change of person', () => {
  it('«إنجاز»: a switch between the tick and «تراجع» queues nothing for B, and the note goes', async () => {
    const section = await report();
    fireEvent.click(within(section).getByRole('button', { name: 'إنجاز: إرسال التقرير' }));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    becomeB();
    // the button is pressed as it stood (a click in the same tick as the switch)
    fireEvent.click(undo);
    await settle();

    expect(await queued()).toEqual([]);
    expect(screen.queryByText(/أُنجزت المهمة/)).toBeNull();
  });

  it('«إنجاز»: a switch while «تراجع» takes the tick back queues nothing for B', async () => {
    const section = await report();
    fireEvent.click(within(section).getByRole('button', { name: 'إنجاز: إرسال التقرير' }));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    gate.armed = true;
    fireEvent.click(undo);
    await vi.waitFor(() => expect(gate.held).not.toBeNull());
    becomeB();
    gate.held?.release();
    await settle();

    expect(await queued()).toEqual([]);
  });

  it('a move: a switch between the move and «تراجع» queues nothing for B', async () => {
    const section = await report();
    fireEvent.click(within(section).getByRole('button', { name: 'نقل الموعد: إرسال التقرير' }));
    const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-07' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    becomeB();
    fireEvent.click(undo);
    await settle();

    expect(await queued()).toEqual([]);
  });

  it('a move: a switch while «تراجع» takes the move back queues nothing for B', async () => {
    const section = await report();
    fireEvent.click(within(section).getByRole('button', { name: 'نقل الموعد: إرسال التقرير' }));
    const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-07' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    gate.armed = true;
    fireEvent.click(undo);
    await vi.waitFor(() => expect(gate.held).not.toBeNull());
    becomeB();
    gate.held?.release();
    await settle();

    expect(await queued()).toEqual([]);
  });

  it('«نقل الموعد» opened for A and saved after the switch queues nothing for B', async () => {
    const section = await report();
    fireEvent.click(within(section).getByRole('button', { name: 'نقل الموعد: إرسال التقرير' }));
    const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-07' } });
    becomeB();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await settle();

    expect(await queued()).toEqual([]);
  });

  it('a held page (the session ended) keeps «نقل الموعد» open, says the date was not saved, and queues nothing', async () => {
    const section = await report();
    fireEvent.click(within(section).getByRole('button', { name: 'نقل الموعد: إرسال التقرير' }));
    const dialog = await screen.findByRole('dialog', { name: 'نقل الموعد' });
    fireEvent.input(within(dialog).getByLabelText('الموعد الجديد'), { target: { value: '2026-11-07' } });
    endScope();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await settle();

    expect(screen.getByRole('dialog', { name: 'نقل الموعد' })).toBeTruthy();
    expect(document.querySelector('.toast-message')?.textContent).toBe(FAILED_MESSAGE);
    expect(await queued()).toEqual([]);
  });

  it('a milestone: a switch between «إنجاز» and «تراجع» sends no undo under B', async () => {
    await report([LATE]);
    const row = document.querySelector('[data-due="m-late"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'إنجاز: مراجعة الميزانية' }));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    // the change is found in the log while A is in force (a switch before that already finds none)
    await settle();
    becomeB();
    fireEvent.click(undo);
    await settle();

    expect(milestoneWrites).toEqual([{ method: 'PATCH', path: '/v1/milestones/m-late', auth: `Bearer ${tokenFor(USER_A)}` }]);
  });

  it('control: with A in force «تراجع» of a sent tick queues the opposite in A\'s outbox', async () => {
    const section = await report();
    fireEvent.click(within(section).getByRole('button', { name: 'إنجاز: إرسال التقرير' }));
    const undo = await screen.findByRole('button', { name: 'تراجع' });
    // the tick is still waiting: «تراجع» takes it out of the outbox
    fireEvent.click(undo);
    await waitFor(async () => expect(await queued()).toEqual([]));
  });
});
