// @vitest-environment happy-dom
// V2-P1 (D-158 م1): the preferences of the quick-action rail: the default, the rules (an order, a hidden
// set, never more shown than MAX_VISIBLE), and the way they are kept on this device (kv 'quick-rail', the
// person's own database, back to the default on a change of person). Real IndexedDB, real scope.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const A_DB = `yawmi-user-${USER_A}`;

async function boot() {
  vi.resetModules();
  return {
    qa: await import('../../src/shell/quick-actions'),
    scope: await import('../../src/sync/scope'),
    outbox: await import('../../src/sync/outbox'),
  };
}
type Booted = Awaited<ReturnType<typeof boot>>;
let tab: Booted;

beforeEach(async () => {
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  tab = await boot();
  tab.scope.loadScope();
  tab.scope.setCurrentUser(USER_A);
});

afterEach(() => {
  tab.outbox.closeDb();
  localStorage.clear();
});

describe('the quick actions', () => {
  it('are the eight of the plan, each with an emoji, a label and a way', () => {
    const { QUICK_ACTIONS } = tab.qa;
    expect(Object.keys(QUICK_ACTIONS).sort()).toEqual(['breath', 'calendar', 'evening', 'focus', 'habit', 'mood', 'morning', 'task']);
    expect(QUICK_ACTIONS.habit).toEqual({ emoji: '🔁', label: 'عادة جديدة', href: '/habits/new' });
    expect(QUICK_ACTIONS.task).toEqual({ emoji: '✅', label: 'مهمة جديدة', href: '/tasks?new=1' });
    expect(QUICK_ACTIONS.calendar).toEqual({ emoji: '📅', label: 'في التقويم', href: '/tasks?new=1&due=today' });
    expect(QUICK_ACTIONS.focus).toEqual({ emoji: '⏱️', label: 'جلسة تركيز', href: '/focus' });
    expect(QUICK_ACTIONS.breath).toEqual({ emoji: '🌬️', label: 'التنفّس', href: '/breath' });
    expect(QUICK_ACTIONS.morning).toEqual({ emoji: '🌅', label: 'الصباح', href: '/day/morning' });
    expect(QUICK_ACTIONS.evening).toEqual({ emoji: '🌙', label: 'المساء', href: '/day/evening' });
    // the quick log has no mood to take yet, so the way is the evening page
    expect(QUICK_ACTIONS.mood).toEqual({ emoji: '🙂', label: 'المزاج', href: '/day/evening' });
  });

  it('default rail shows five actions in order', async () => {
    const { DEFAULT_ORDER, defaultRail, visibleActions, railStore } = tab.qa;
    expect(DEFAULT_ORDER).toEqual(['habit', 'task', 'calendar', 'focus', 'morning']);
    expect(visibleActions(defaultRail())).toEqual(DEFAULT_ORDER);
    // nothing saved: the default
    await railStore.restore();
    expect(visibleActions(railStore.get())).toEqual(DEFAULT_ORDER);
    // the rest are known to the rail, hidden
    expect([...defaultRail().hidden].sort()).toEqual(['breath', 'evening', 'mood']);
    expect(new Set(defaultRail().order).size).toBe(8);
  });

  it('hide and reorder persist after reload', async () => {
    const { defaultRail, setShown, move, railStore, visibleActions } = tab.qa;
    let prefs = defaultRail();
    prefs = setShown(prefs, 'morning', false);
    prefs = setShown(prefs, 'breath', true);
    prefs = move(prefs, 'breath', 'up');
    prefs = move(prefs, 'breath', 'up');
    railStore.update(prefs);
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'quick-rail')).toEqual(prefs));
    expect(visibleActions(prefs)).toEqual(['habit', 'task', 'calendar', 'breath', 'focus']);

    // a reload: new modules, the same database
    tab.outbox.closeDb();
    tab = await boot();
    tab.scope.loadScope();
    await tab.qa.railStore.restore();
    const again = tab.qa.railStore.get();
    expect(again).toEqual(prefs);
    expect(tab.qa.visibleActions(again)).toEqual(['habit', 'task', 'calendar', 'breath', 'focus']);
  });

  it('person change resets the rail to the default', async () => {
    const { defaultRail, setShown, railStore, visibleActions, DEFAULT_ORDER } = tab.qa;
    railStore.update(setShown(defaultRail(), 'mood', true));
    await vi.waitFor(async () => expect(await readNamed(A_DB, 'kv', 'quick-rail')).not.toBeUndefined());

    tab.scope.setCurrentUser(USER_B);
    // B has saved nothing: the default, not A's rail
    await railStore.restore();
    expect(visibleActions(railStore.get())).toEqual(DEFAULT_ORDER);
    // a save made for A after the change is not written for B
    tab.scope.setCurrentUser(USER_A);
    await railStore.restore();
    expect(visibleActions(railStore.get())).toContain('mood');
  });

  it('cannot show more than MAX_VISIBLE', () => {
    const { MAX_VISIBLE, defaultRail, setShown, canShow, normalizeRail, visibleActions } = tab.qa;
    expect(MAX_VISIBLE).toBe(8);
    // the limit is a limit on what is shown: with room for five, a sixth is refused and the rail is unchanged
    const five = defaultRail();
    expect(canShow(five, 5)).toBe(false);
    expect(setShown(five, 'breath', true, 5)).toEqual(five);
    expect(canShow(five, 6)).toBe(true);
    expect(visibleActions(setShown(five, 'breath', true, 6))).toHaveLength(6);
    // all eight may be shown, and no more than eight ever are (a saved value with doubles is cleaned)
    let all = defaultRail();
    for (const id of ['breath', 'evening', 'mood'] as const) all = setShown(all, id, true);
    expect(visibleActions(all)).toHaveLength(8);
    expect(canShow(all)).toBe(false);
    const messy = normalizeRail({ order: [...all.order, ...all.order, 'nope'], hidden: [] });
    expect(visibleActions(messy)).toHaveLength(8);
    // a saved rail with too many shown for a smaller limit is cut from the end
    expect(visibleActions(normalizeRail({ order: all.order, hidden: [] }, 6))).toEqual(all.order.slice(0, 6));
  });

  it('makes sense of any saved value: unknown ids go, missing ones come back hidden', () => {
    const { normalizeRail, defaultRail, visibleActions } = tab.qa;
    expect(normalizeRail(undefined)).toEqual(defaultRail());
    expect(normalizeRail('x')).toEqual(defaultRail());
    expect(normalizeRail({ order: 'x', hidden: 3 })).toEqual(defaultRail());
    const odd = normalizeRail({ order: ['mood', 'task', 'task', 'zzz'], hidden: ['task', 'qqq'] });
    expect(odd.order).toHaveLength(8);
    expect(odd.order.slice(0, 2)).toEqual(['mood', 'task']);
    expect(visibleActions(odd)).toEqual(['mood']);
  });

  it('moves one step and stops at the ends', () => {
    const { defaultRail, move } = tab.qa;
    const rail = defaultRail();
    expect(move(rail, rail.order[0] as never, 'up')).toEqual(rail);
    expect(move(rail, rail.order[7] as never, 'down')).toEqual(rail);
    const moved = move(rail, 'task', 'down');
    expect(moved.order.slice(0, 3)).toEqual(['habit', 'calendar', 'task']);
  });
});
