// @vitest-environment happy-dom
// SEC-5 round 3 (isolation review of 8eb0f7b, MUST): the settings in memory that belong to one person (the
// time zone and week start of W4, the digits) go back to the defaults on EVERY change of person, in every
// tab, not only in the tab that ran the sign-out. The tab that follows another tab's sign-out
// (`applyExternal(null)`) does an SPA `navigate('/login')` with no reload, so what is in memory stays: if a
// second person then pairs in that page, their pages and the events they log would be dated in the first
// person's zone until their own settings arrive (or the whole session, when that read fails).
//
// Two tabs are two instances of the modules (`vi.resetModules`) on one localStorage, as in
// `tests/cross-tab.test.ts`. Real scope, real calendar and digits modules; nothing is stubbed.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

/** A tab: its own copy of every module the settings of a person live in. */
async function openTab() {
  vi.resetModules();
  return {
    scope: await import('../../src/sync/scope'),
    calendar: await import('../../src/lib/calendar'),
    format: await import('../../src/lib/format'),
    settingsCalendar: await import('../../src/settings/calendar'),
    digits: await import('../../src/settings/digits'),
    outbox: await import('../../src/sync/outbox'),
    auth: await import('../../src/api/auth'),
  };
}
type Tab = Awaited<ReturnType<typeof openTab>>;

const DEFAULTS = { timeZone: 'Asia/Riyadh', weekStart: 'sun' };
const TOKYO = { time_zone: 'Asia/Tokyo', week_start: 'mon' } as const;

let tabs: Tab[];

beforeEach(() => {
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  tabs = [];
});

afterEach(() => {
  for (const tab of tabs) tab.outbox.closeDb();
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** A tab that works for A, with A's zone, week start and digits in force. */
async function tabOfA(): Promise<Tab> {
  const tab = await openTab();
  tabs.push(tab);
  tab.scope.loadScope();
  tab.scope.setCurrentUser(USER_A);
  tab.settingsCalendar.applyCalendar(TOKYO);
  tab.digits.applyDigits('arab', false);
  expect(tab.calendar.getCalendar()).toEqual({ timeZone: 'Asia/Tokyo', weekStart: 'mon' });
  expect(tab.format.getDigits()).toBe('arab');
  return tab;
}

describe('another tab signed the person out, and the next person pairs in this page', () => {
  it("this tab follows the sign-out through the stored person: the first person's calendar and digits are gone at once, and still when the second person pairs", async () => {
    const two = await tabOfA();

    // Tab 1 (another tab of the same browser) signs A out. It shares localStorage; its message reaches this
    // tab through the channel, or its next read of the stored person does the same (`syncScope`).
    const one = await openTab();
    tabs.push(one);
    one.scope.setCurrentUser(null);
    two.scope.syncScope();
    expect(two.scope.currentUser()).toBeNull();
    expect(two.calendar.getCalendar()).toEqual(DEFAULTS);
    expect(two.format.getDigits()).toBe('latn');

    // B pairs in this very page (no reload happened): nothing of A's is in force before B's settings land.
    two.scope.setCurrentUser(USER_B);
    expect(two.calendar.getCalendar()).toEqual(DEFAULTS);
    expect(two.format.getDigits()).toBe('latn');
  });

  it("the sign-out arrives the way it really does (a `storage` event read by `watchOtherTabs`), and B pairs through `commitPairing`: nothing of A's stays in force after either step", async () => {
    const two = await tabOfA();
    const stop = two.scope.watchOtherTabs();

    // Another tab removed the stored person: the browser delivers one `storage` event to every other tab.
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: null }));
    expect(two.scope.currentUser()).toBeNull();
    expect(two.calendar.getCalendar()).toEqual(DEFAULTS);
    expect(two.format.getDigits()).toBe('latn');

    // B pairs in this page with the real call of the pairing page (no reload happened).
    two.auth.commitPairing({ token: tokenFor(USER_B), deviceId: null });
    expect(two.scope.currentUser()).toBe(USER_B);
    expect(two.calendar.getCalendar()).toEqual(DEFAULTS);
    expect(two.format.getDigits()).toBe('latn');
    stop();
    two.auth.clearAccessToken();
  });

  it("the second person's own settings still apply once they arrive", async () => {
    const two = await tabOfA();
    const one = await openTab();
    tabs.push(one);
    one.scope.setCurrentUser(null);
    two.scope.syncScope();
    two.scope.setCurrentUser(USER_B);
    two.settingsCalendar.applyCalendar({ time_zone: 'Europe/London', week_start: 'sat' });
    two.digits.applyDigits('arab', false);
    expect(two.calendar.getCalendar()).toEqual({ timeZone: 'Europe/London', weekStart: 'sat' });
    expect(two.format.getDigits()).toBe('arab');
  });
});

describe('every kind of change of person puts the defaults back', () => {
  const changes: [string, (tab: Tab) => void][] = [
    ['a sign-in of another person in this tab', (tab) => tab.scope.setCurrentUser(USER_B)],
    ['the end of the session here', (tab) => tab.scope.endScope()],
    [
      'another tab that switched to another person (read from the stored person)',
      (tab) => {
        localStorage.setItem('yawmi.user', USER_B);
        tab.scope.syncScope();
      },
    ],
    ['a refreshed token that names another person', (tab) => tab.scope.followTokenUser(USER_B)],
  ];

  it.each(changes)('%s', async (_name, change) => {
    const tab = await tabOfA();
    change(tab);
    expect(tab.calendar.getCalendar()).toEqual(DEFAULTS);
    expect(tab.format.getDigits()).toBe('latn');
  });

  it('control: a note that is not a change of person (the unsettled-change marker) keeps them', async () => {
    const tab = await tabOfA();
    tab.scope.setSessionUnresolved({ previous: USER_A });
    tab.scope.setSessionUnresolved(null);
    expect(tab.calendar.getCalendar()).toEqual({ timeZone: 'Asia/Tokyo', weekStart: 'mon' });
    expect(tab.format.getDigits()).toBe('arab');
  });

  it('control: signing the same person in again changes nothing', async () => {
    const tab = await tabOfA();
    tab.scope.setCurrentUser(USER_A);
    tab.scope.syncScope();
    expect(tab.calendar.getCalendar()).toEqual({ timeZone: 'Asia/Tokyo', weekStart: 'mon' });
    expect(tab.format.getDigits()).toBe('arab');
  });
});
