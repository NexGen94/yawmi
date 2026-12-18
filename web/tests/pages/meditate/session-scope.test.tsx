// @vitest-environment happy-dom
// SEC-7 M1 (b)(c) and M2: the session page records a finished session (the saved line, the queued event, the
// session joining the week of this visit). It records only for the person it began for, and says «حُفظت
// الجلسة» only once the event is queued.
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../../src/api/auth';
import { fmt } from '../../../src/lib/format';
import { resetMeditateStore, useMeditateStore } from '../../../src/meditate/local';
import { liveRun, resetSession } from '../../../src/shell/session';
import MeditatePage from '../../../src/pages/meditate';
import { closeDb } from '../../../src/sync/outbox';
import { endScope, setCurrentUser, syncScope, userDbName } from '../../../src/sync/scope';
import { json, stubServer } from '../../helpers/ai-fixtures';
import { keysNamed } from '../../helpers/idb-named';
import { freshDevice, becomeB } from '../../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../../helpers/tokens';

let beforeEvent: (() => void) | undefined;
let afterEvent: (() => void) | undefined;
let endCalls = 0;
vi.mock('../../../src/data/events', async (original) => {
  const real = await original<typeof import('../../../src/data/events')>();
  return {
    ...real,
    endMeditation: async (...args: Parameters<typeof real.endMeditation>) => {
      endCalls += 1;
      const before = beforeEvent;
      beforeEvent = undefined;
      before?.();
      const id = await real.endMeditation(...args);
      const after = afterEvent;
      afterEvent = undefined;
      after?.();
      return id;
    },
  };
});
// The stacks of the scope tickets taken while the page is used: none may be taken by a component while it renders.
let ticketStacks: string[] = [];
vi.mock('../../../src/data/cache', async (original) => {
  const real = await original<typeof import('../../../src/data/cache')>();
  return {
    ...real,
    scopeTicket: () => {
      ticketStacks.push(new Error().stack ?? '');
      return real.scopeTicket();
    },
  };
});
vi.mock('../../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const NOW = Date.parse('2026-11-10T09:00:00Z');
const SETTLE_MS = 10_000;
const QUESTION = 'كيف كان الذهن في هذه الجلسة؟';
const B_DB = userDbName(USER_B);
const SAVED_LINE = /حُفظت الجلسة/;
const A_DB = userDbName(USER_A);
const SIGNED_OUT = 'yawmi-signed-out';
const followB = (): void => {
  localStorage.setItem('yawmi.user', USER_B);
  syncScope();
};

let rejections: unknown[];
const onRejection = (reason: unknown): void => void rejections.push(reason);

beforeEach(() => {
  resetSession();
  freshDevice();
  resetMeditateStore();
  beforeEvent = afterEvent = undefined;
  endCalls = 0;
  rejections = [];
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  history.replaceState(null, '', '/meditate');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  stubServer({ 'GET /v1/breath/sessions': () => json({ items: [] }) });
  process.on('unhandledRejection', onRejection);
});
afterEach(async () => {
  resetSession();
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
const press = (name: string | RegExp): void => void fireEvent.click(screen.getByRole('button', { name }));
const settle = (): Promise<void> => act(async () => new Promise((resolve) => setTimeout(resolve, 120)));

/** Opens the page and runs the settle: the minutes are running. */
async function beginSession(minutes: number): Promise<void> {
  render(
    <LocationProvider>
      <MeditatePage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التأمل' });
  if ([5, 10, 15, 20].includes(minutes)) fireEvent.click(screen.getByRole('radio', { name: fmt.num(minutes) }));
  else fireEvent.input(screen.getByLabelText('مدة أخرى بالدقائق'), { target: { value: String(minutes) } });
  press('بدء التأمل');
  await screen.findByText(/تبدأ الجلسة بعد/);
  await at(SETTLE_MS);
  await screen.findByRole('timer');
}

/** Runs a session to its end and passes the question over: the page records it. */
async function finishAndPass(): Promise<void> {
  await beginSession(5);
  await at(SETTLE_MS + 300_000);
  await screen.findByText(QUESTION);
  press('تجاوز السؤال');
}

/** The page is left in the middle of the minutes: the shell holds the run, and the person it belongs to is the
 *  one that is decided when it is recorded. */
describe('a run of a person who is no longer in force (M1 b)', () => {
  it('after this tab signed out mid-run, the run is dropped: leaving the page records nothing, shows nothing, queues nothing', async () => {
    await beginSession(5);
    await at(SETTLE_MS + 60_000);
    endScope();
    expect(liveRun()).toBeNull();

    await act(async () => cleanup());
    await settle();

    // read after the page is gone: `cleanup` unmounts every rendered hook too
    const store = renderHook(() => useMeditateStore());
    expect(store.result.current).toEqual({ sessions: [], saved: null });
    expect(endCalls).toBe(0);
    expect(await keysNamed(SIGNED_OUT, 'outbox')).toEqual([]);
  });

  it('after the page followed another tab to B, the run is dropped: nothing for B, nothing rejected, and A has no run left', async () => {
    await beginSession(5);
    await at(SETTLE_MS + 60_000);
    followB();
    expect(liveRun()).toBeNull();

    await act(async () => cleanup());
    await settle();

    const store = renderHook(() => useMeditateStore());
    expect(store.result.current).toEqual({ sessions: [], saved: null });
    expect(endCalls).toBe(0);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('a run left aside and then dropped by a change of person is not recorded when its time comes, for anyone', async () => {
    await beginSession(1);
    await at(SETTLE_MS + 59_900);
    await act(async () => cleanup());
    expect(liveRun()?.kind).toBe('meditate');
    followB();
    expect(liveRun()).toBeNull();
    // the time would have come 100 ms later on the real clock
    await at(SETTLE_MS + 60_100);
    await settle();
    expect(endCalls).toBe(0);
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('control: a run left aside by A and ended by its time is queued once, for A', async () => {
    await beginSession(1);
    await at(SETTLE_MS + 59_900);
    await act(async () => cleanup());
    await at(SETTLE_MS + 60_100);
    await waitFor(() => expect(endCalls).toBe(1));
    await settle();
    expect(endCalls).toBe(1);
    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(liveRun()).toBeNull();
  });
});

describe('a session whose person changes while its event is queued (M1 c)', () => {
  it("a change of person in this tab does not add A's session to B's week", async () => {
    const store = renderHook(() => useMeditateStore());
    afterEvent = becomeB;

    await finishAndPass();
    await waitFor(() => expect(endCalls).toBe(1));
    await settle();

    expect(store.result.current.sessions).toEqual([]);
  });
});

// SEC-7 (push review): a session that ended under A waits for its question. A change of person in this tab does not
// hold the page, so the answer (or leaving the page) would queue A's session in B's outbox: the person of the session
// is the one in force when it ended.
describe('a change of person in this tab while the question after the session is open', () => {
  it("passing the question over after the switch queues nothing for B", async () => {
    await beginSession(5);
    await at(SETTLE_MS + 300_000);
    await screen.findByText(QUESTION);
    await act(async () => becomeB());

    press('تجاوز السؤال');
    await settle();

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('leaving the page with the question open after the switch queues nothing for B', async () => {
    await beginSession(5);
    await at(SETTLE_MS + 300_000);
    await screen.findByText(QUESTION);
    await act(async () => becomeB());

    await act(async () => cleanup());
    await settle();

    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });
});

// SEC-7 (isolation review): the page is not unmounted by a change of person in this tab (the shell drops the run, the
// page and its plan stay). The minutes must not begin, end or be recorded under the next person.
describe('a change of person in this tab while the page holds the settle or the minutes', () => {
  it('a switch in the minutes, then «إنهاء»: no question, nothing queued for B or A, and leaving queues nothing', async () => {
    await beginSession(5);
    await at(SETTLE_MS + 60_000);
    await act(async () => becomeB());

    press('إنهاء');
    await settle();
    expect(screen.queryByText(QUESTION)).toBeNull();
    await act(async () => cleanup());
    await settle();

    expect(endCalls).toBe(0);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(await keysNamed(A_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('a switch in the minutes, then their planned time: no question and nothing queued for B', async () => {
    await beginSession(5);
    await at(SETTLE_MS + 60_000);
    await act(async () => becomeB());

    await at(SETTLE_MS + 300_000);
    await settle();
    expect(screen.queryByText(QUESTION)).toBeNull();
    await act(async () => cleanup());
    await settle();

    expect(endCalls).toBe(0);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
  });

  it('a switch in the settle: the minutes do not begin under B with this plan, and nothing is queued', async () => {
    render(
      <LocationProvider>
        <MeditatePage />
      </LocationProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    await act(async () => becomeB());

    await at(SETTLE_MS);
    await settle();

    expect(liveRun()).toBeNull();
    expect(screen.queryByRole('timer')).toBeNull();
    await act(async () => cleanup());
    await settle();
    expect(endCalls).toBe(0);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
  });
});

// The person of the session is decided at «بدء التأمل», in the click, not while the session page is drawn: reading
// the scope reads the stored person and can notify listeners, which must never happen while rendering.
describe('the person of the session is decided at «بدء التأمل»', () => {
  it('the session page takes no scope ticket while it is drawn', async () => {
    render(
      <LocationProvider>
        <MeditatePage />
      </LocationProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: 'التأمل' });
    ticketStacks = [];
    press('بدء التأمل');
    await screen.findByText(/تبدأ الجلسة بعد/);
    await at(SETTLE_MS);
    await screen.findByRole('timer');

    expect(ticketStacks.length).toBeGreaterThan(0);
    expect(ticketStacks.filter((stack) => /\bat \S*\b(MeditateSession|SessionRoute)\b/.test(stack))).toEqual([]);
  });
});

describe('the saved line is shown once the event is queued (M2)', () => {
  it('a refused enqueue shows no saved line, remembers no session, and leaves no unhandled rejection', async () => {
    const store = renderHook(() => useMeditateStore());
    beforeEvent = followB;

    await finishAndPass();
    await waitFor(() => expect(endCalls).toBe(1));
    await settle();

    expect(screen.queryByText(SAVED_LINE)).toBeNull();
    expect(store.result.current).toEqual({ sessions: [], saved: null });
    expect(rejections).toEqual([]);
  });

  it("control: with A in force the event is queued for A, the session is remembered and the saved line shows", async () => {
    const store = renderHook(() => useMeditateStore());

    await finishAndPass();
    await screen.findByText(SAVED_LINE);
    await waitFor(() => expect(store.result.current.sessions).toHaveLength(1));

    expect(await keysNamed(A_DB, 'outbox')).toHaveLength(1);
  });
});
