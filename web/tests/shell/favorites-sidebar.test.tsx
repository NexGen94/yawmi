// @vitest-environment happy-dom
// V2-P1 (D-158 م6): «المفضلة» under the main items of the side panel; icons with a tip when the panel is
// collapsed to the rail; nothing at all when there are none.
import 'fake-indexeddb/auto';

import { act, cleanup, render, screen, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { restoreFavorites, toggleFavorite } from '../../src/data/favorites';
import { isActive } from '../../src/shell/nav';
import { Sidebar } from '../../src/shell/Sidebar';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { USER_A, USER_B } from '../helpers/tokens';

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
  closeDb();
  localStorage.clear();
  loadScope();
});

async function addAll(): Promise<void> {
  await restoreFavorites();
  await act(() => {
    toggleFavorite({ kind: 'task', ref: 't-1', title: 'اتصال بالمصرف' });
    toggleFavorite({ kind: 'habit', ref: 'H-1', title: 'القراءة' });
    toggleFavorite({ kind: 'goal', ref: 'G 2', title: 'هدف السنة' });
  });
}

describe('the favorites of the side panel', () => {
  it('sidebar lists favorites and hides the section when empty', async () => {
    render(<Sidebar path="/" />);
    const side = screen.getByRole('complementary', { name: 'الشريط الجانبي' });
    // none: no heading, no list, no empty box
    await act(() => restoreFavorites());
    expect(within(side).queryByText('المفضلة')).toBeNull();
    expect(side.querySelector('.nav-favorites')).toBeNull();

    await addAll();
    const section = await within(side).findByRole('list', { name: 'المفضلة' });
    expect(within(side).getByText('المفضلة').tagName).toBe('P');
    const links = within(section).getAllByRole('link');
    // newest first: the goal, the habit, the task
    expect(links.map((a) => a.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['هدف السنة', 'القراءة', 'اتصال بالمصرف']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/goals/G%202', '/habits/H-1', '/tasks?task=t-1']);

    // it comes after the main groups, before the foot
    const groups = side.querySelector('.sidebar-nav') as HTMLElement;
    expect(groups.contains(section)).toBe(true);
    const items = [...groups.querySelectorAll('.nav-list')];
    expect(items.at(-1)).toBe(section);
  });

  it('marks the favorite whose page is open', async () => {
    render(<Sidebar path="/habits/H-1" />);
    await addAll();
    const section = await screen.findByRole('list', { name: 'المفضلة' });
    expect(within(section).getByRole('link', { name: 'القراءة' }).getAttribute('aria-current')).toBe('page');
    expect(within(section).getByRole('link', { name: 'هدف السنة' }).getAttribute('aria-current')).toBeNull();
  });

  it('collapsed to the rail: an icon for each, the title as its tip and its name', async () => {
    localStorage.setItem('yawmi.rail', '1');
    render(<Sidebar path="/" />);
    await addAll();
    const section = await screen.findByRole('list', { name: 'المفضلة' });
    const links = within(section).getAllByRole('link');
    expect(links).toHaveLength(3);
    for (const a of links) {
      expect(a.getAttribute('title')).toBe(a.getAttribute('aria-label'));
      expect(a.querySelector('svg')).not.toBeNull();
    }
    expect(links.map((a) => a.getAttribute('title'))).toEqual(['هدف السنة', 'القراءة', 'اتصال بالمصرف']);
    // no visible heading on the rail; the list keeps its name for a screen reader
    expect(screen.getByRole('complementary').querySelector('.nav-favorites .nav-group-label')).toBeNull();
  });

  it('favorites reset on person change: the next person sees none', async () => {
    render(<Sidebar path="/" />);
    await addAll();
    await screen.findByRole('list', { name: 'المفضلة' });
    await act(() => {
      setCurrentUser(USER_B);
    });
    expect(screen.queryByRole('list', { name: 'المفضلة' })).toBeNull();
  });

  it('nav marks goals active on /mission', () => {
    expect(isActive('/goals', '/mission')).toBe(true);
    expect(isActive('/goals', '/goals')).toBe(true);
    expect(isActive('/goals', '/goals/G-1')).toBe(true);
    expect(isActive('/goals', '/goals/G-1/edit')).toBe(false);
    expect(isActive('/habits', '/mission')).toBe(false);
  });
});
