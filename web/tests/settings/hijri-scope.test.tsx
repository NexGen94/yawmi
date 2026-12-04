// @vitest-environment happy-dom
// SEC-5 on the calendar's Hijri switch (W12): the choice is written to the device's own kv store, and that
// write follows the scope in force when it runs. A page that outlived its person (held: this tab's own
// session ended, or another tab paired someone else and a reload follows) writes nothing of the person's
// own, so the switch asks `mayAct()` before it saves. Real IndexedDB, real scope; no stub.
import { fireEvent, render, screen } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, describe, expect, it } from 'vitest';

import CalendarPage from '../../src/pages/calendar';
import { readNamed } from '../helpers/idb-named';
import { useCalendarHarness } from '../helpers/calendar-fixtures';
import { endScope, loadScope, scopeHeld, setCurrentUser, watchOtherTabs } from '../../src/sync/scope';
import { USER_A, USER_B } from '../helpers/tokens';

useCalendarHarness();

const A_DB = `yawmi-user-${USER_A}`;
const B_DB = `yawmi-user-${USER_B}`;
const SIGNED_OUT_DB = 'yawmi-signed-out';

const hijriSwitch = (): HTMLElement => screen.getByRole('switch', { name: 'الهجري بجانب الميلادي' });

async function openPage(): Promise<void> {
  history.replaceState(null, '', '/calendar?view=month&day=2026-11-10');
  render(
    <LocationProvider>
      <CalendarPage />
    </LocationProvider>,
  );
  await screen.findByRole('heading', { level: 1, name: 'التقويم' });
  await screen.findByRole('switch', { name: 'الهجري بجانب الميلادي' });
}

/** Waits long enough for a fire-and-forget kv write to land, if there is one. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

async function savedAnywhere(): Promise<unknown[]> {
  const names = [A_DB, B_DB, SIGNED_OUT_DB];
  return Promise.all(names.map((name) => readNamed(name, 'kv', 'hijri')));
}

afterEach(() => {
  setCurrentUser(null);
  localStorage.clear();
  loadScope();
});

describe("the Hijri switch writes only while the page's person holds", () => {
  it('control: the signed-in person saves their own choice in their own database', async () => {
    setCurrentUser(USER_A);
    await openPage();
    fireEvent.click(hijriSwitch());
    await settle();
    expect(await readNamed(A_DB, 'kv', 'hijri')).toBe(false);
  });

  it("a held page (its own session ended) saves the choice in no one's database", async () => {
    setCurrentUser(USER_A);
    await openPage();
    endScope();
    fireEvent.click(hijriSwitch());
    await settle();
    expect(await savedAnywhere()).toEqual([undefined, undefined, undefined]);
  });

  it("a held page (another tab paired B) does not save A's choice into B's database", async () => {
    setCurrentUser(USER_A);
    await openPage();
    const stop = watchOtherTabs();
    localStorage.setItem('yawmi.user', USER_B);
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: USER_B }));
    expect(scopeHeld()).toBe(true);
    fireEvent.click(hijriSwitch());
    await settle();
    expect(await savedAnywhere()).toEqual([undefined, undefined, undefined]);
    stop();
  });
});
