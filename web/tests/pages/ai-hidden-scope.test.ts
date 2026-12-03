// @vitest-environment happy-dom
// SEC-5 round 4 (isolation review of 7534e57, SHOULD): which AI lines were hidden, by day, kicker and
// place, is kept on this device, so it is per person like the databases: B's home page must not hide
// the lines A hid on the same day.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { lineKey, readHidden, writeHidden } from '../../src/pages/home/ai-hidden';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { USER_A, USER_B } from '../helpers/tokens';

const DAY = '2026-11-10';

beforeEach(() => {
  localStorage.clear();
  loadScope();
});
afterEach(() => {
  localStorage.clear();
  loadScope();
});

describe('the hidden AI lines', () => {
  it("are one person's: B sees none of what A hid, and A finds theirs again", () => {
    setCurrentUser(USER_A);
    writeHidden(new Set([lineKey(DAY, 'رؤية الصباح', 0)]));
    expect([...readHidden()]).toEqual([lineKey(DAY, 'رؤية الصباح', 0)]);

    setCurrentUser(USER_B);
    expect([...readHidden()]).toEqual([]);
    writeHidden(new Set([lineKey(DAY, 'المساء', 1)]));

    setCurrentUser(USER_A);
    expect([...readHidden()]).toEqual([lineKey(DAY, 'رؤية الصباح', 0)]);
    setCurrentUser(USER_B);
    expect([...readHidden()]).toEqual([lineKey(DAY, 'المساء', 1)]);
  });

  it('nobody signed in on a browser that uses accounts reads and writes none of a person', () => {
    setCurrentUser(USER_A);
    writeHidden(new Set([lineKey(DAY, 'رؤية الصباح', 0)]));
    setCurrentUser(null);
    expect([...readHidden()]).toEqual([]);
  });

  it('control: a browser from before accounts keeps its choice under the old key', () => {
    writeHidden(new Set([lineKey(DAY, 'رؤية الصباح', 0)]));
    expect(localStorage.getItem('yawmi.ai-hidden')).toContain('رؤية الصباح');
    expect([...readHidden()]).toEqual([lineKey(DAY, 'رؤية الصباح', 0)]);
  });
});
