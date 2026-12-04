// @vitest-environment happy-dom
// SEC-7 M1 (a): the meditate store is module memory (the sessions the server does not hold yet, the saved
// line, the choices). A change of person in this tab does not reload the page, so it must be emptied then:
// B's `/meditate` must not show A's minutes, A's saved line or A's choices.
import 'fake-indexeddb/auto';

import { act, renderHook } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BreathSessionOut } from '../../src/breath/calc';
import { getChoice, noteSaved, rememberSession, resetMeditateStore, setChoice, useMeditateStore } from '../../src/meditate/local';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { USER_A, USER_B } from '../helpers/tokens';

const session: BreathSessionOut = {
  id: '00000000-0000-7000-8000-000000000001',
  day: '2026-11-10',
  started_at: '2026-11-10T09:00:00Z',
  ended_at: '2026-11-10T09:10:00Z',
  pattern: 'silent',
  breaths_per_min: null,
  duration_seconds: 600,
  completed: true,
  feeling: null,
  kind: 'meditation',
};

beforeEach(() => {
  freshDevice();
  resetMeditateStore();
  setCurrentUser(USER_A);
});
afterEach(() => {
  resetMeditateStore();
  closeDb();
});

describe('the meditate store on a change of person', () => {
  it("B's store holds none of A's sessions, saved line or choices", () => {
    const { result } = renderHook(() => useMeditateStore());
    act(() => {
      rememberSession(session);
      noteSaved({ offline: false });
      setChoice({ minutes: 20, bell: 'none', sound: true });
    });
    expect(result.current.sessions).toEqual([session]);

    act(() => setCurrentUser(USER_B));

    expect(result.current).toEqual({ sessions: [], saved: null });
    expect(getChoice().minutes).not.toBe(20);
  });

  it('control: with A still in force the store keeps what A finished', () => {
    const { result } = renderHook(() => useMeditateStore());
    act(() => {
      rememberSession(session);
      noteSaved({ offline: false });
    });

    expect(result.current.sessions).toEqual([session]);
    expect(result.current.saved).toEqual({ offline: false });
  });
});
