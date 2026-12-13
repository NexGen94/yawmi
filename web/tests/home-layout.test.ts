// @vitest-environment happy-dom
// The home page layout kept on the device (V2-P2): which cards show, in what order, and how dense. One
// stored value under 'home-layout', in the database of the person in force, like the digits setting.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { kvGet, kvSet } from '../src/data/cache';
import {
  CORE_CARDS,
  defaultLayout,
  HOME_CARDS,
  hideCard,
  loadLayout,
  moveCard,
  saveLayout,
  type HomeCardId,
  type HomeLayout,
} from '../src/home/layout';
import { closeDb } from '../src/sync/outbox';
import { loadScope, setCurrentUser } from '../src/sync/scope';
import { freshDevice } from './helpers/scope-fixtures';
import { USER_A, USER_B } from './helpers/tokens';

beforeEach(() => {
  freshDevice();
});
afterEach(() => {
  closeDb();
  localStorage.clear();
  loadScope();
});

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe('home layout', () => {
  it('core cards cannot be hidden', async () => {
    expect([...CORE_CARDS]).toEqual(['indicators', 'tasks', 'habits']);
    // hiding a core card is refused
    const start = defaultLayout();
    for (const id of CORE_CARDS) expect(hideCard(start, id, true).hidden).not.toContain(id);
    // a stored value that hides them (an old or edited copy) is repaired on load, and never loses a card
    await kvSet('home-layout', { order: ['late', 'habits', 'tasks'], hidden: ['tasks', 'habits', 'indicators', 'nope', 'late'], compact: 'yes' });
    const loaded = await loadLayout();
    expect(loaded.hidden).toEqual(['late']);
    expect(new Set(loaded.order)).toEqual(new Set(HOME_CARDS));
    expect(loaded.order.length).toBe(HOME_CARDS.length);
    expect(loaded.order.slice(0, 3)).toEqual(['late', 'habits', 'tasks']);
    expect(loaded.compact).toBe(false);
  });

  it('starts from a default that shows the three core cards first and keeps the rest of the cards optional', async () => {
    const layout = await loadLayout();
    expect(layout).toEqual(defaultLayout());
    expect(layout.order.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
    expect(layout.compact).toBe(false);
    // what the sample moved off the first screen is off by default
    for (const id of ['entries', 'domains', 'summary', 'quick'] as HomeCardId[]) expect(layout.hidden).toContain(id);
  });

  it('hide, reorder and compact persist after reload', async () => {
    const base = defaultLayout();
    const next: HomeLayout = { ...moveCard(hideCard(base, 'late', true), 'quick', -1), compact: true };
    saveLayout(next);
    await settle();
    expect(await kvGet('home-layout')).toEqual(next);
    // a reload is a new module state reading the same device
    closeDb();
    const again = await loadLayout();
    expect(again).toEqual(next);
    expect(again.hidden).toContain('late');
    expect(again.compact).toBe(true);
    expect(again.order.indexOf('quick')).toBe(base.order.indexOf('quick') - 1);
  });

  it('moves a card by one place and stops at the ends', () => {
    const base = defaultLayout();
    expect(moveCard(base, base.order[0] as HomeCardId, -1)).toEqual(base);
    const last = base.order[base.order.length - 1] as HomeCardId;
    expect(moveCard(base, last, 1)).toEqual(base);
    const moved = moveCard(base, 'tasks', 1);
    expect(moved.order.indexOf('tasks')).toBe(base.order.indexOf('tasks') + 1);
  });

  it('layout resets on person change', async () => {
    setCurrentUser(USER_A);
    saveLayout({ ...defaultLayout(), compact: true, hidden: ['late', 'entries', 'domains'] });
    await settle();
    expect((await loadLayout()).compact).toBe(true);
    // B signs in on the same device: B has their own database, so B starts from the default
    setCurrentUser(USER_B);
    expect(await loadLayout()).toEqual(defaultLayout());
    // and A's choice is still A's
    setCurrentUser(USER_A);
    expect((await loadLayout()).compact).toBe(true);
  });

  it('writes nothing into the database of another person when the person changed under a save', async () => {
    setCurrentUser(USER_A);
    saveLayout({ ...defaultLayout(), compact: true });
    setCurrentUser(USER_B);
    await settle();
    expect(await kvGet('home-layout')).toBeUndefined();
  });
});
