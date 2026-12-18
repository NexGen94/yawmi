// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAccessToken } from '../../src/api/auth';
import { clearBreathRun, handOverToFocus, startBreathRun } from '../../src/breath/run';
import { scopeTicket } from '../../src/data/cache';
import { loadSession } from '../../src/focus/timer';
import { peekFollowUp, setFollowUp } from '../../src/focus/start';
import { liveRun, resetSession } from '../../src/shell/session';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { becomeB, freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A } from '../helpers/tokens';

// The focus after a breath belongs to the person the breath was for (security review of V3-02): the person is decided
// when the breath ends, before the await that records it, so an account switch in that await starts nothing for the new
// account and leaves nothing of the old one's follow-up behind.

const gate: { release: () => void; reached: boolean } = { release: () => undefined, reached: false };
vi.mock('../../src/data/events', async (original) => ({
  ...(await original<typeof import('../../src/data/events')>()),
  endBreath: vi.fn(
    () =>
      new Promise<void>((resolve) => {
        gate.reached = true;
        gate.release = resolve;
      }),
  ),
}));
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 5));
};

beforeEach(() => {
  resetSession();
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
  gate.reached = false;
});
afterEach(() => {
  clearBreathRun();
  resetSession();
  closeDb();
});

describe('the hand-over of a breath to the focus after it', () => {
  it('an account switch while the end of the breath is recorded starts no focus for the new account and leaks no follow-up', async () => {
    setFollowUp({ minutes: 25 });
    // a plan of 0.01 minute: the shell ends it by itself, with no page open
    expect(startBreathRun({ pattern: 'calm', rate: 6, minutes: 0.01, cue: null })).not.toBeNull();
    await vi.waitFor(() => expect(gate.reached).toBe(true), { timeout: 3000 });
    // B signs in over this tab while A's breath is being recorded
    becomeB();
    gate.release();
    await flush();
    expect(await loadSession()).toBeNull();
    expect(peekFollowUp()).toBeNull();
    expect(liveRun()).toBeNull();
  });

  it('starts nothing for a ticket of a person who is no longer in force, and starts the focus for the one who is', async () => {
    const ticket = scopeTicket();
    becomeB();
    expect(await handOverToFocus({ minutes: 25 }, ticket)).toBe(false);
    expect(await loadSession()).toBeNull();
    expect(await handOverToFocus({ minutes: 25 }, scopeTicket())).toBe(true);
    expect((await loadSession())?.plannedMinutes).toBe(25);
  });
});
