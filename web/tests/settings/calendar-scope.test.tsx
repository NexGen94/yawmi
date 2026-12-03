// @vitest-environment happy-dom
// SEC-5 on the calendar restore (W4): `restoreCalendar` reads the saved settings reply at the start and puts
// its zone and week start in force. The read can end after the person changed (a sign-in or a sign-out right
// at the start); the copy it read belongs to the scope it was started for, so it is applied only while that
// scope holds. Real IndexedDB, real scope; no stub.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getCalendar, resetCalendar } from '../../src/lib/calendar';
import { restoreCalendar } from '../../src/settings/calendar';
import { settingsQueryKey } from '../../src/settings/data';
import { closeDb } from '../../src/sync/outbox';
import { endScope, loadScope, setCurrentUser } from '../../src/sync/scope';
import { seedNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;
const LONDON = { time_zone: 'Europe/London', week_start: 'sat' };
const DEFAULTS = { timeZone: 'Asia/Riyadh', weekStart: 'sun' };

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  resetCalendar();
});

afterEach(() => {
  resetCalendar();
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('the calendar restore at the start, in the scope it was started for', () => {
  it('control: the signed-in person at the start gets their own saved zone and week start', async () => {
    await seedNamed(A_DB, 'cache', settingsQueryKey, { value: LONDON, savedAt: '2026-11-10T00:00:00Z' });
    await restoreCalendar();
    expect(getCalendar()).toEqual({ timeZone: 'Europe/London', weekStart: 'sat' });
  });

  it("a read that ends after another person was paired puts the first person's zone in force for no one", async () => {
    await seedNamed(A_DB, 'cache', settingsQueryKey, { value: LONDON, savedAt: '2026-11-10T00:00:00Z' });
    const restored = restoreCalendar();
    setCurrentUser(USER_B);
    await restored;
    expect(getCalendar()).toEqual(DEFAULTS);
  });

  it('a read that ends after the sign-out puts no zone in force', async () => {
    await seedNamed(A_DB, 'cache', settingsQueryKey, { value: LONDON, savedAt: '2026-11-10T00:00:00Z' });
    const restored = restoreCalendar();
    endScope();
    await restored;
    expect(getCalendar()).toEqual(DEFAULTS);
  });
});
