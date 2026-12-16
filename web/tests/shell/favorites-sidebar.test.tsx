// @vitest-environment happy-dom
// V2-P1 (D-158 م6), V3-02 (D-171 #8): «المفضلة» under the main items of the side panel (ten rows, then «عرض الكل (n)»
// for up to fifty); one star when the panel is collapsed to the rail; nothing at all when there are none.
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MAX_FAVORITES, restoreFavorites, SIDEBAR_FAVORITES, toggleFavorite } from '../../src/data/favorites';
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
  await act(async () => {
    await toggleFavorite({ kind: 'task', ref: 't-1', title: 'اتصال بالمصرف' });
    await toggleFavorite({ kind: 'habit', ref: 'H-1', title: 'القراءة' });
    await toggleFavorite({ kind: 'goal', ref: 'G 2', title: 'هدف السنة' });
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
    expect(within(side).queryByRole('button', { name: /عرض الكل/ })).toBeNull();

    await addAll();
    const section = await within(side).findByRole('list', { name: 'المفضلة' });
    expect(within(side).getByText('المفضلة').closest('p')?.className).toBe('nav-group-label');
    // three are all there is: no «عرض الكل»
    expect(within(side).queryByRole('button', { name: /عرض الكل/ })).toBeNull();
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

  it('collapsed to the rail: one star with the count, which opens the sheet of all of them', async () => {
    localStorage.setItem('yawmi.rail', '1');
    render(<Sidebar path="/" />);
    await addAll();
    const star = await screen.findByRole('button', { name: 'المفضلة (3)' });
    expect(star.getAttribute('title')).toBe('المفضلة');
    expect(star.querySelector('svg')).not.toBeNull();
    // no visible heading, no list of rows on the rail
    expect(screen.getByRole('complementary').querySelector('.nav-favorites .nav-group-label, .fav-list')).toBeNull();
    fireEvent.click(star);
    const sheet = await screen.findByRole('dialog', { name: 'المفضلة (3)' });
    expect(within(sheet).getAllByRole('link').map((a) => a.textContent)).toEqual(['هدف السنة', 'القراءة', 'اتصال بالمصرف']);
  });

  it('lists ten and opens all fifty with «عرض الكل (n)»; the eleventh star drops none', async () => {
    render(<Sidebar path="/" />);
    await restoreFavorites();
    await act(async () => {
      for (let i = 1; i <= SIDEBAR_FAVORITES; i += 1) await toggleFavorite({ kind: 'task', ref: `t-${i}`, title: `مهمة ${i}` });
    });
    const side = screen.getByRole('complementary', { name: 'الشريط الجانبي' });
    expect(within(side).queryByRole('button', { name: /عرض الكل/ })).toBeNull();
    // the eleventh: the tenth (the first starred) stays in the list the sheet opens, the panel still lists ten
    await act(async () => {
      await toggleFavorite({ kind: 'task', ref: 't-11', title: 'مهمة 11' });
    });
    const list = await screen.findByRole('list', { name: 'المفضلة' });
    expect(within(list).getAllByRole('link')).toHaveLength(SIDEBAR_FAVORITES);
    const all = within(side).getByRole('button', { name: /عرض الكل/ });
    expect(all.textContent).toBe('عرض الكل (11)');
    fireEvent.click(all);
    const sheet = await screen.findByRole('dialog', { name: 'المفضلة (11)' });
    const titles = within(sheet).getAllByRole('link').map((a) => a.textContent);
    expect(titles).toHaveLength(11);
    expect(titles).toContain('مهمة 1');
    expect(titles[0]).toBe('مهمة 11');
    // up to fifty, then the sheet says so and the fifty-first is refused
    await act(async () => {
      for (let i = 12; i <= MAX_FAVORITES; i += 1) await toggleFavorite({ kind: 'task', ref: `t-${i}`, title: `مهمة ${i}` });
    });
    expect(within(sheet).getAllByRole('link')).toHaveLength(MAX_FAVORITES);
    expect(within(sheet).getByRole('status').textContent).toContain('ممتلئة');
    expect(await toggleFavorite({ kind: 'task', ref: 't-51', title: 'مهمة 51' })).toBe(false);
    expect(within(sheet).getAllByRole('link')).toHaveLength(MAX_FAVORITES);
    expect(within(sheet).getByText('مهمة 1')).toBeTruthy();
  });

  it('Escape closes the sheet and gives the focus back to «عرض الكل»', async () => {
    render(<Sidebar path="/" />);
    await restoreFavorites();
    await act(async () => {
      for (let i = 1; i <= 12; i += 1) await toggleFavorite({ kind: 'task', ref: `t-${i}`, title: `مهمة ${i}` });
    });
    const all = await screen.findByRole('button', { name: /عرض الكل/ });
    fireEvent.click(all);
    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(all);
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

  it('nav marks the goals active on their own pages, and /mission is its own item (رسالتي ورؤيتي)', () => {
    expect(isActive('/goals', '/mission')).toBe(false);
    expect(isActive('/mission', '/mission')).toBe(true);
    expect(isActive('/goals', '/goals')).toBe(true);
    expect(isActive('/goals', '/goals/G-1')).toBe(true);
    expect(isActive('/goals', '/goals/G-1/edit')).toBe(false);
    expect(isActive('/habits', '/mission')).toBe(false);
  });
});
