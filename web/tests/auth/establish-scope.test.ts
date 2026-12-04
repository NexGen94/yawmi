// @vitest-environment happy-dom
// SEC-7 R2b: `establishSession` asks `GET /v1/me` before it writes the device record. If that request is
// refused and the refresh brings another person's token, this tab now works for B: A's new device id must not
// be written into B's database.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearAccessToken, setAccessToken } from '../../src/api/auth';
import { establishSession } from '../../src/auth/session';
import { closeDb } from '../../src/sync/outbox';
import { setCurrentUser, userDbName } from '../../src/sync/scope';
import { json, stubServer } from '../helpers/ai-fixtures';
import { readNamed } from '../helpers/idb-named';
import { freshDevice } from '../helpers/scope-fixtures';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

const A_DB = userDbName(USER_A);
const B_DB = userDbName(USER_B);

beforeEach(() => {
  freshDevice();
  clearAccessToken();
  setCurrentUser(USER_A);
  setAccessToken(tokenFor(USER_A));
});
afterEach(() => {
  clearAccessToken();
  closeDb();
  vi.unstubAllGlobals();
});

describe('establishSession writes the device record for the person it began for', () => {
  it("a /v1/me whose refresh names B writes no device id or name into B's database", async () => {
    let meCalls = 0;
    stubServer({
      'GET /v1/me': () => (++meCalls === 1 ? json({ detail: 'expired' }, 401) : json({ id: USER_B })),
      'POST /v1/auth/refresh': () => json({ access_token: tokenFor(USER_B) }),
    });

    const me = await establishSession({ deviceId: 'dev-a', deviceName: 'متصفح الحاسوب' });

    expect(me).toEqual({ id: USER_B });
    expect(await readNamed(B_DB, 'kv', 'device_id')).toBeUndefined();
    expect(await readNamed(B_DB, 'kv', 'device_name')).toBeUndefined();
  });

  it("control: with no refresh the device id and name are in A's database", async () => {
    stubServer({ 'GET /v1/me': () => json({ id: USER_A }) });

    await establishSession({ deviceId: 'dev-a', deviceName: 'متصفح الحاسوب' });

    expect(await readNamed(A_DB, 'kv', 'device_id')).toBe('dev-a');
    expect(await readNamed(A_DB, 'kv', 'device_name')).toBe('متصفح الحاسوب');
  });
});
