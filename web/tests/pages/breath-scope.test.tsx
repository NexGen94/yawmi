// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../src/api/auth';
import { clearFollowUp } from '../../src/focus/start';
import { peekBreathRun } from '../../src/breath/run';
import BreathPage from '../../src/pages/breath';
import { liveRun, resetSession } from '../../src/shell/session';
import { SessionBar } from '../../src/shell/SessionBar';
import { closeDb } from '../../src/sync/outbox';
import { endScope, setCurrentUser, syncScope, userDbName } from '../../src/sync/scope';
import { json, settings, stubServer } from '../helpers/ai-fixtures';
import { keysNamed } from '../helpers/idb-named';
import { becomeB, freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

// A breath put aside on the bar belongs to the person who began it (D-171 #13, SEC-7): a change of person drops it,
// and its time coming later records nothing, for anyone. Driven through the real page, the real bar and the real scope.

let afterBreathEvent: (() => void) | undefined;
vi.mock('../../src/data/events', async (original) => {
  const real = await original<typeof import('../../src/data/events')>();
  return {
    ...real,
    endBreath: async (...args: Parameters<typeof real.endBreath>) => {
      const id = await real.endBreath(...args);
      const hook = afterBreathEvent;
      afterBreathEvent = undefined;
      hook?.();
      return id;
    },
  };
});
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const NOW = Date.parse('2026-11-10T09:00:00Z');
const A_DB = userDbName(USER_A);
const B_DB = userDbName(USER_B);
const SIGNED_OUT = 'yawmi-signed-out';

let rejections: unknown[];
const onRejection = (reason: unknown): void => void rejections.push(reason);

beforeEach(() => {
  resetSession();
  clearFollowUp();
  freshDevice();
  rejections = [];
  afterBreathEvent = undefined;
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  history.replaceState(null, '', '/breath');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  stubServer({
    'GET /v1/settings': () => json(settings({ breath_weekly_target_min: 30 })),
    'GET /v1/breath/sessions': () => json({ items: [] }),
    'PATCH /v1/settings': (call) => json(settings(call.body as object)),
  });
  process.on('unhandledRejection', onRejection);
});

afterEach(async () => {
  resetSession();
  clearFollowUp();
  process.off('unhandledRejection', onRejection);
  await act(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

const at = async (ms: number): Promise<void> => {
  vi.setSystemTime(NOW + ms);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
};
const settle = (ms = 150): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

function Shell({ open }: { open: boolean }) {
  return (
    <LocationProvider>
      <SessionBar path={open ? '/breath' : '/tasks'} />
      {open && <BreathPage />}
    </LocationProvider>
  );
}

/** A one-minute breath begun on the page, then the page left: the shell holds it, 100 ms before its end. */
async function beginAndLeave(): Promise<void> {
  const view = render(<Shell open />);
  await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
  fireEvent.input(screen.getByRole('slider', { name: 'المدة' }), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'بدء' }));
  await screen.findByRole('img', { name: /فقاعة التنفّس/ });
  await at(59_900);
  view.rerender(<Shell open={false} />);
  await settle(40);
  expect(liveRun()?.kind).toBe('breath');
}

describe('a breath put aside by a person who is no longer in force', () => {
  it('after this tab signed out, the run is dropped: no bar, no run, and its time coming later queues nothing', async () => {
    await beginAndLeave();
    endScope();
    expect(liveRun()).toBeNull();
    expect(peekBreathRun()).toBeNull();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'جلسة جارية' })).toBeNull());
    // the time would have come 100 ms later on the real clock
    await at(60_100);
    await settle();
    expect(await keysNamed(SIGNED_OUT, 'outbox')).toEqual([]);
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('after the tab followed another tab to B, nothing is queued for B or for A', async () => {
    await beginAndLeave();
    localStorage.setItem('yawmi.user', USER_B);
    syncScope();
    expect(liveRun()).toBeNull();
    await at(60_100);
    await settle();
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('control: with the same person in force, the time coming while away queues the session once, for that person', async () => {
    await beginAndLeave();
    await at(60_100);
    await waitFor(async () => expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1));
    await settle(300);
    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(liveRun()).toBeNull();
  });
});

/** A one-minute breath run to its end on the page: the question after it is open. */
async function runToQuestion(): Promise<void> {
  render(<Shell open />);
  await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
  fireEvent.input(screen.getByRole('slider', { name: 'المدة' }), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'بدء' }));
  await screen.findByRole('img', { name: /فقاعة التنفّس/ });
  await at(60_000);
  await screen.findByRole('group', { name: 'الشعور بعد الجلسة' });
}

// SEC-7 (push review): a breath that ended under A waits for its question. A change of person in this tab does not
// hold the page, so the answer (or leaving the page) would queue A's breath in B's outbox: the person of the breath
// is the one in force when it ended.
describe('a change of person in this tab while the question after the breath is open', () => {
  it('answering after the switch queues nothing for B', async () => {
    await runToQuestion();
    await act(async () => becomeB());

    fireEvent.click(screen.getByRole('button', { name: 'أهدأ' }));
    await settle();

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('leaving the page with the question open after the switch queues nothing for B', async () => {
    await runToQuestion();
    await act(async () => becomeB());

    await act(async () => cleanup());
    await settle();

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('control: answered with A in force, the breath is queued once, for A', async () => {
    await runToQuestion();

    fireEvent.click(screen.getByRole('button', { name: 'أهدأ' }));

    await waitFor(async () => expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1));
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });
});

describe('a change of person in this tab while the hold test runs', () => {
  it("«انتهاء الحبس» after the switch queues A's test for nobody", async () => {
    render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    fireEvent.click(screen.getByRole('button', { name: 'بدء الحبس' }));
    await at(20_000);
    await act(async () => becomeB());

    fireEvent.click(screen.getByRole('button', { name: 'انتهاء الحبس' }));
    await settle();

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('control: stopped with A in force, the test is queued once, for A', async () => {
    render(<Shell open />);
    await screen.findByRole('heading', { level: 1, name: 'التنفّس' });
    fireEvent.click(screen.getByRole('button', { name: 'بدء الحبس' }));
    await at(20_000);

    fireEvent.click(screen.getByRole('button', { name: 'انتهاء الحبس' }));

    await waitFor(async () => expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1));
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });
});

// SEC-7 (isolation review): the breath of this visit joins the page's week until the server holds it. A change of
// person in this tab does not reload the page: none of A's breaths may stay in, or be added to, B's week.
describe("the week of this visit after a change of person in this tab", () => {
  it("A's breath, queued and shown, is gone from the week once B is in force", async () => {
    await runToQuestion();
    fireEvent.click(screen.getByRole('button', { name: 'أهدأ' }));
    await screen.findByText('1 من 30 دقيقة');

    await act(async () => becomeB());

    await screen.findByText('0 من 30 دقيقة');
  });

  it("a switch while A's breath is queued does not add it to B's week", async () => {
    await runToQuestion();
    afterBreathEvent = becomeB;

    fireEvent.click(screen.getByRole('button', { name: 'أهدأ' }));
    await settle();

    expect(screen.getByText('0 من 30 دقيقة')).toBeTruthy();
    expect(rejections).toEqual([]);
  });
});
