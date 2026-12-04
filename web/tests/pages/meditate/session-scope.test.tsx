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
import MeditatePage from '../../../src/pages/meditate';
import { closeDb } from '../../../src/sync/outbox';
import { endScope, setCurrentUser, syncScope, userDbName } from '../../../src/sync/scope';
import { json, stubServer } from '../../helpers/ai-fixtures';
import { keysNamed } from '../../helpers/idb-named';
import { freshDevice } from '../../helpers/scope-fixtures';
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
const becomeB = (): void => {
  setCurrentUser(USER_B);
  setAccessToken(tokenFor(USER_B));
};
const followB = (): void => {
  localStorage.setItem('yawmi.user', USER_B);
  syncScope();
};

let rejections: unknown[];
const onRejection = (reason: unknown): void => void rejections.push(reason);

beforeEach(() => {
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
  fireEvent.click(screen.getByRole('radio', { name: fmt.num(minutes) }));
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

describe('a session of a page that no longer belongs to its person (M1 b)', () => {
  it('after this tab signed out, leaving the page records nothing: no saved line, no session, no queued event', async () => {
    await beginSession(5);
    await at(SETTLE_MS + 60_000);
    endScope();

    await act(async () => cleanup());
    await settle();

    // read after the page is gone: `cleanup` unmounts every rendered hook too
    const store = renderHook(() => useMeditateStore());
    expect(store.result.current).toEqual({ sessions: [], saved: null });
    expect(endCalls).toBe(0);
    expect(await keysNamed(SIGNED_OUT, 'outbox')).toEqual([]);
  });

  it('after the page followed another tab to B, leaving it records nothing, queues nothing for B, and rejects nothing', async () => {
    await beginSession(5);
    await at(SETTLE_MS + 60_000);
    followB();

    await act(async () => cleanup());
    await settle();

    const store = renderHook(() => useMeditateStore());
    expect(store.result.current).toEqual({ sessions: [], saved: null });
    expect(endCalls).toBe(0);
    expect(await keysNamed(B_DB, 'outbox')).toEqual([]);
    expect(rejections).toEqual([]);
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
