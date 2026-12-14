// @vitest-environment happy-dom
// V2-P1 (D-158 م1): the quick-action rail. Beside the side panel at 1200px and up it is a column of emoji
// links at the opposite edge; under 1200px it is one floating «اختصارات» that opens a drawer with the same
// links. «تخصيص» opens a dialog: a switch per action and «أعلى»/«أسفل». Real scope and IndexedDB.
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { DEFAULT_ORDER, QUICK_ACTIONS, railStore } from '../../src/shell/quick-actions';
import { QuickRail } from '../../src/shell/QuickRail';
import { readNamed } from '../helpers/idb-named';
import { USER_A, USER_B } from '../helpers/tokens';

const styles = resolve(import.meta.dirname, '..', '..', 'src', 'styles');
function withStyles(): void {
  const style = document.createElement('style');
  style.textContent = ['tokens.css', 'base.css', 'components.css', 'layout.css'].map((name) => readFileSync(join(styles, name), 'utf8')).join('\n');
  document.head.append(style);
}

const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
  setWidth(1440);
});

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('style').forEach((s) => s.remove());
  closeDb();
  localStorage.clear();
  loadScope();
});

const names = (root: HTMLElement): (string | null)[] => within(root).getAllByRole('link').map((a) => a.getAttribute('aria-label'));
const labelsOf = (ids: readonly (keyof typeof QUICK_ACTIONS)[]): string[] => ids.map((id) => QUICK_ACTIONS[id].label);

describe('the rail at 1200px and up', () => {
  it('default rail shows five actions in order, as links to their places', async () => {
    render(<QuickRail />);
    const rail = await screen.findByRole('complementary', { name: 'اختصارات سريعة' });
    expect(names(rail)).toEqual(labelsOf(DEFAULT_ORDER));
    const links = within(rail).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/habits/new', '/tasks?new=1', '/tasks?new=1&due=today', '/focus', '/day/morning']);
    // the emoji is decoration: the name is the label
    expect(links.map((a) => a.querySelector('[aria-hidden="true"]')?.textContent)).toEqual(['🔁', '✅', '📅', '⏱️', '🌅']);
    // «تخصيص» is the last control of the rail
    const last = [...rail.querySelectorAll('a, button')].at(-1);
    expect(last?.getAttribute('aria-label')).toBe('تخصيص');
    // no floating button at this size
    expect(screen.queryByRole('button', { name: 'اختصارات' })).toBeNull();
  });

  it('every rail button has an accessible name and 44px target', async () => {
    withStyles();
    render(<QuickRail />);
    const rail = await screen.findByRole('complementary', { name: 'اختصارات سريعة' });
    const controls = [...rail.querySelectorAll<HTMLElement>('a, button')];
    expect(controls).toHaveLength(6);
    for (const el of controls) {
      const name = el.getAttribute('aria-label') ?? '';
      expect(name, el.outerHTML).not.toBe('');
      expect(el.getAttribute('title'), el.outerHTML).toBe(name);
      expect(getComputedStyle(el).getPropertyValue('min-block-size'), el.outerHTML).toBe('44px');
      expect(getComputedStyle(el).getPropertyValue('min-inline-size'), el.outerHTML).toBe('44px');
    }
    // the rail itself is a 56px column
    expect(getComputedStyle(rail).getPropertyValue('inline-size')).toBe('56px');
  });

  it('«تخصيص» opens a dialog: hiding, showing and moving change the rail at once and are kept', async () => {
    render(<QuickRail />);
    const rail = await screen.findByRole('complementary', { name: 'اختصارات سريعة' });
    fireEvent.click(within(rail).getByRole('button', { name: 'تخصيص' }));
    const dialog = await screen.findByRole('dialog', { name: 'تخصيص الاختصارات' });
    // eight switches, five on
    const switches = within(dialog).getAllByRole('switch');
    expect(switches).toHaveLength(8);
    expect(switches.filter((s) => s.getAttribute('aria-checked') === 'true')).toHaveLength(5);

    fireEvent.click(within(dialog).getByRole('switch', { name: 'الصباح' }));
    fireEvent.click(within(dialog).getByRole('switch', { name: 'التنفّس' }));
    fireEvent.click(within(dialog).getByRole('button', { name: /التنفّس.*أعلى/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /التنفّس.*أعلى/ }));
    await waitFor(() => expect(names(rail)).toEqual(['عادة جديدة', 'مهمة جديدة', 'في التقويم', 'التنفّس', 'جلسة تركيز']));

    // kept at once, in the person's own database
    const saved = await waitFor(async () => {
      const value = await readNamed<{ order: string[]; hidden: string[] }>(`yawmi-user-${USER_A}`, 'kv', 'quick-rail');
      expect(value).not.toBeUndefined();
      return value;
    });
    expect(saved?.hidden).not.toContain('breath');
    expect(saved?.hidden).toContain('morning');
    await railStore.restore();
    expect(railStore.get()).toEqual(saved);

    // the first row cannot go up, the last cannot go down
    const ups = within(dialog).getAllByRole('button', { name: /أعلى/ });
    const downs = within(dialog).getAllByRole('button', { name: /أسفل/ });
    expect(ups).toHaveLength(8);
    expect((ups[0] as HTMLButtonElement).disabled).toBe(true);
    expect((downs[7] as HTMLButtonElement).disabled).toBe(true);
  });

  it('person change resets the rail to the default', async () => {
    render(<QuickRail />);
    const rail = await screen.findByRole('complementary', { name: 'اختصارات سريعة' });
    fireEvent.click(within(rail).getByRole('button', { name: 'تخصيص' }));
    const dialog = await screen.findByRole('dialog', { name: 'تخصيص الاختصارات' });
    fireEvent.click(within(dialog).getByRole('switch', { name: 'المزاج' }));
    await waitFor(() => expect(names(rail)).toContain('المزاج'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'إغلاق' }));

    setCurrentUser(USER_B);
    await waitFor(() => expect(names(rail)).toEqual(labelsOf(DEFAULT_ORDER)));
  });
});

describe('the rail under 1200px', () => {
  it('is one floating «اختصارات» that opens a drawer with the same actions', async () => {
    setWidth(390);
    render(<QuickRail />);
    expect(screen.queryByRole('complementary', { name: 'اختصارات سريعة' })).toBeNull();
    const fab = await screen.findByRole('button', { name: 'اختصارات' });
    expect(fab.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(fab);
    const drawer = await screen.findByRole('dialog', { name: 'اختصارات سريعة' });
    const links = within(drawer).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(DEFAULT_ORDER.map((id) => `${QUICK_ACTIONS[id].emoji}${QUICK_ACTIONS[id].label}`));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(DEFAULT_ORDER.map((id) => QUICK_ACTIONS[id].href));
    // the same customization
    expect(within(drawer).getByRole('button', { name: 'تخصيص' })).toBeTruthy();
    // no «المفضلة» without favorites
    expect(within(drawer).queryByRole('heading', { name: 'المفضلة' })).toBeNull();
  });

  it('every control of the floating button and the drawer has a name and a 44px target', async () => {
    setWidth(390);
    withStyles();
    render(<QuickRail />);
    const fab = await screen.findByRole('button', { name: 'اختصارات' });
    expect(getComputedStyle(fab).getPropertyValue('min-block-size')).toBe('44px');
    expect(getComputedStyle(fab).getPropertyValue('min-inline-size')).toBe('44px');
    fireEvent.click(fab);
    const drawer = await screen.findByRole('dialog', { name: 'اختصارات سريعة' });
    for (const el of drawer.querySelectorAll<HTMLElement>('.quick-link, .quick-customize')) {
      expect(getComputedStyle(el).getPropertyValue('min-block-size'), el.outerHTML).toBe('44px');
    }
  });
});
