// @vitest-environment happy-dom
// The home page layout kept on the device (V2-P2): which cards show, in what order, and how dense. One
// stored value under 'home-layout', in the database of the person in force, like the digits setting.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { kvGet, kvSet } from '../src/data/cache';
import { CORE_CARDS, defaultLayout, HOME_CARDS, loadLayout, saveLayout, type HomeCardId, type HomeLayout } from '../src/home/layout';
import { hideCard, moveCard } from '../src/home/layout-edit';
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
  it('core cards cannot be hidden, and stay pinned at the top in their order (V3-04, the prototype)', async () => {
    expect([...CORE_CARDS]).toEqual(['indicators', 'tasks', 'habits']);
    // hiding a core card is refused
    const start = defaultLayout();
    for (const id of CORE_CARDS) expect(hideCard(start, id, true).hidden).not.toContain(id);
    // a stored value that hides them (an old or edited copy) is repaired on load, and never loses a card
    await kvSet('home-layout', { order: ['mission', 'habits', 'tasks'], hidden: ['tasks', 'habits', 'indicators', 'nope', 'late', 'mission'], compact: 'yes' });
    const loaded = await loadLayout();
    expect(loaded.hidden).toEqual(['late', 'mission']);
    expect(new Set(loaded.order)).toEqual(new Set(HOME_CARDS));
    expect(loaded.order.length).toBe(HOME_CARDS.length);
    expect(loaded.order.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
    // the cards the stored order does not name come in at their default place
    expect(loaded.order.slice(3, 9)).toEqual(['review', 'closed', 'plan', 'goals', 'late', 'mission']);
    expect(loaded.compact).toBe(false);
  });

  it('starts from a default that shows the three core cards first and keeps the rest of the cards optional', async () => {
    const layout = await loadLayout();
    expect(layout).toEqual(defaultLayout());
    expect(layout.order).toEqual([
      'indicators', 'tasks', 'habits', 'review', 'closed', 'plan', 'goals', 'late', 'mission', 'quick', 'entries', 'summary', 'domains',
    ]);
    expect(layout.compact).toBe(false);
    // what the sample moved off the first screen is off by default (HOME.md §5); the late list is in the tasks card
    expect([...layout.hidden].sort()).toEqual(['domains', 'entries', 'late', 'mission', 'quick', 'summary']);
  });

  it('a layout kept before v3 takes the new cards at their default place, and turns the late list off', async () => {
    await kvSet('home-layout', {
      order: ['indicators', 'tasks', 'habits', 'late', 'mission', 'quick', 'entries', 'summary', 'domains'],
      hidden: ['entries', 'domains', 'summary', 'quick'],
      compact: true,
    });
    const loaded = await loadLayout();
    expect(loaded.order).toEqual([
      'indicators', 'tasks', 'habits', 'review', 'closed', 'plan', 'goals', 'late', 'mission', 'quick', 'entries', 'summary', 'domains',
    ]);
    // the person's own switches stand: the mission they kept on stays on, the new cards come on; the late list goes
    // off as in the v3 default (its milestones are in the tasks card now)
    expect(loaded.hidden).toEqual(['entries', 'domains', 'summary', 'quick', 'late']);
    expect(loaded.compact).toBe(true);
  });

  it('hide, reorder and compact persist after reload', async () => {
    const base = defaultLayout();
    const next: HomeLayout = { ...moveCard(hideCard(base, 'plan', true), 'quick', -1), compact: true };
    saveLayout(next);
    await settle();
    expect(await kvGet('home-layout')).toEqual(next);
    // a reload is a new module state reading the same device
    closeDb();
    const again = await loadLayout();
    expect(again).toEqual(next);
    expect(again.hidden).toContain('plan');
    expect(again.compact).toBe(true);
    expect(again.order.indexOf('quick')).toBe(base.order.indexOf('quick') - 1);
  });

  it('moves a card by one place and stops at the ends; the core cards neither move nor are passed', () => {
    const base = defaultLayout();
    const last = base.order[base.order.length - 1] as HomeCardId;
    expect(moveCard(base, last, 1)).toEqual(base);
    // the first card under the core ones goes no higher
    expect(moveCard(base, 'review', -1)).toEqual(base);
    for (const id of CORE_CARDS) {
      expect(moveCard(base, id, 1)).toEqual(base);
      expect(moveCard(base, id, -1)).toEqual(base);
    }
    const moved = moveCard(base, 'plan', 1);
    expect(moved.order.indexOf('plan')).toBe(base.order.indexOf('plan') + 1);
    expect(moveCard(base, 'goals', -1).order.indexOf('goals')).toBe(base.order.indexOf('goals') - 1);
  });

  it('layout resets on person change', async () => {
    setCurrentUser(USER_A);
    saveLayout({ ...defaultLayout(), compact: true, hidden: ['plan', 'entries', 'domains'] });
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
