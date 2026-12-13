// @vitest-environment happy-dom
// V2-P1 review fix: a change made to the rail while the saved rail is still being read is the person's
// latest word. The read must not put the older saved rail over it (the same rule as the favorites, whose
// read keeps a star pressed meanwhile on top).
import 'fake-indexeddb/auto';

import { cleanup, render, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { kvSet } from '../../src/data/cache';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { defaultRail, setShown, useRail, visibleActions, type RailPrefs } from '../../src/shell/quick-actions';
import { readNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;

let latest: { prefs: RailPrefs; update(next: RailPrefs): void } | null = null;
function Probe() {
  latest = useRail();
  return <output data-testid="shown">{visibleActions(latest.prefs).join(',')}</output>;
}

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  // a pass through another person leaves the module's memory at its start, as a fresh page has it
  setCurrentUser(USER_B);
  setCurrentUser(USER_A);
  latest = null;
});

afterEach(() => {
  cleanup();
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('useRail while the saved rail is being read', () => {
  it('keeps a change made before the read ends, and keeps it on the device', async () => {
    // what the device kept: the default with «المزاج» shown
    const saved = setShown(defaultRail(), 'mood', true);
    await kvSet('quick-rail', saved);

    const view = render(<Probe />);
    // the read is out; the person hides «الصباح» now, on the rail they see (the default)
    const next = setShown(defaultRail(), 'morning', false);
    latest?.update(next);

    // let the read end
    await new Promise((resolve) => setTimeout(resolve, 60));
    await waitFor(async () => expect(await readNamed(A_DB, 'kv', 'quick-rail')).toEqual(next));
    expect(latest?.prefs).toEqual(next);
    expect(view.getByTestId('shown').textContent).toBe(visibleActions(next).join(','));
    expect(visibleActions(latest?.prefs ?? saved)).not.toContain('mood');
  });
});
