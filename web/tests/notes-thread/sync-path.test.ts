// @vitest-environment happy-dom
// V2-P7: the path the app's sync and the sign-out take (`notes-thread/stored`), without the thread loaded.
// Nothing kept: no request. A refused note: never sent. A change of person while a count or a run is going:
// nothing of the first person is counted for the next one, and nothing is sent as the first person.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { kvSet } from '../../src/data/cache';
import { countStoredNotes, flushStoredNotes } from '../../src/notes-thread/stored';
import { closeDb } from '../../src/sync/outbox';
import { flushAll } from '../../src/sync/triggers';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';
import { HABIT, server, storedIn } from './harness';

const note = (id: string, body: string, extra: Record<string, unknown> = {}) => ({ id, kind: 'habit', item: HABIT, body, at: new Date().toISOString(), ...extra });
const ID1 = '0193b000-0000-7000-8000-0000000000c1';
const ID2 = '0193b000-0000-7000-8000-0000000000c2';

beforeEach(() => {
  freshDevice();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  localStorage.clear();
  loadScope();
  vi.unstubAllGlobals();
});

function asB(): void {
  setCurrentUser(USER_B);
  setAccessToken(tokenFor(USER_B));
}

describe("the app's sync and the sign-out", () => {
  it('with no note kept make no request for notes; a kept note is sent, a refused one never', async () => {
    const s = server();
    await flushAll(false);
    expect(s.of('POST', '/v1/notes')).toEqual([]);

    await kvSet(`notes-pending:${ID1}`, note(ID1, 'تنتظر'));
    await kvSet(`notes-pending:${ID2}`, note(ID2, 'مرفوضة', { refused: 'gone' }));
    await flushAll(false);
    expect(s.of('POST', '/v1/notes').map((c) => c.body?.body)).toEqual(['تنتظر']);
    expect(await countStoredNotes()).toBe(0); // the refused one is kept, not counted
  });

  it("a count started for one person says nothing of the next person's notes", async () => {
    server();
    const counting = countStoredNotes(); // reads the first person's database (empty)
    asB();
    await kvSet(`notes-pending:${ID1}`, note(ID1, 'للثاني'));
    expect(await counting).toBe(0);
    expect(await countStoredNotes()).toBe(1); // the second person's own count
  });

  it('a run started for one person sends nothing as that person after a change of person', async () => {
    const s = server();
    await kvSet(`notes-pending:${ID1}`, note(ID1, 'للأول'));
    const started = flushStoredNotes(); // reads the first person's database
    asB();
    await started;
    expect(s.of('POST', '/v1/notes')).toEqual([]);
    expect((await storedIn(USER_A)).map((n) => n.body)).toEqual(['للأول']); // still theirs, for later

    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A));
    await flushStoredNotes();
    expect(s.of('POST', '/v1/notes').map((c) => c.auth)).toEqual([`Bearer ${tokenFor(USER_A)}`]);
  });
});
