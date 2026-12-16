// @vitest-environment happy-dom
// V2-P1 (D-158 م6): the star that adds a goal, a habit or a task to the favorites of the side panel.
import 'fake-indexeddb/auto';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getFavorites, isFavorite } from '../../src/data/favorites';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { FavoriteToggle } from '../../src/ui/FavoriteToggle';
import { USER_A, USER_B } from '../helpers/tokens';

const styles = resolve(import.meta.dirname, '..', '..', 'src', 'styles');

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
});

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('style').forEach((s) => s.remove());
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('FavoriteToggle', () => {
  it('is a star button: pressed or not, and named for what a press does', async () => {
    render(<FavoriteToggle kind="habit" itemRef="H-1" title="القراءة" />);
    const star = screen.getByRole('button', { name: 'إضافة إلى المفضلة' });
    expect(star.getAttribute('aria-pressed')).toBe('false');
    expect(star.getAttribute('title')).toBe('إضافة إلى المفضلة');
    expect(star.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');

    fireEvent.click(star);
    await waitFor(() => expect(isFavorite('habit', 'H-1')).toBe(true));
    expect(getFavorites()).toEqual([{ kind: 'habit', ref: 'H-1', title: 'القراءة' }]);
    const on = screen.getByRole('button', { name: 'إزالة من المفضلة' });
    expect(on.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(on);
    await waitFor(() => expect(isFavorite('habit', 'H-1')).toBe(false));
    expect(screen.getByRole('button', { name: 'إضافة إلى المفضلة' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('follows a rename: a starred item shown under a new title is stored under it', async () => {
    const view = render(<FavoriteToggle kind="goal" itemRef="G-1" title="اسم قديم" />);
    fireEvent.click(screen.getByRole('button', { name: 'إضافة إلى المفضلة' }));
    await waitFor(() => expect(getFavorites()).toEqual([{ kind: 'goal', ref: 'G-1', title: 'اسم قديم' }]));

    view.rerender(<FavoriteToggle kind="goal" itemRef="G-1" title="اسم جديد" />);
    await waitFor(() => expect(getFavorites()).toEqual([{ kind: 'goal', ref: 'G-1', title: 'اسم جديد' }]));

    // a star that is off adds nothing, and a blank title (not loaded yet) changes nothing
    view.rerender(<FavoriteToggle kind="goal" itemRef="G-2" title="غير مفضل" />);
    view.rerender(<FavoriteToggle kind="goal" itemRef="G-1" title="" />);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(getFavorites()).toEqual([{ kind: 'goal', ref: 'G-1', title: 'اسم جديد' }]);
  });

  it('a row of many says which one: the name carries what it is for', () => {
    render(<FavoriteToggle kind="task" itemRef="t1" title="مهمة" context="مهمة" />);
    expect(screen.getByRole('button', { name: 'إضافة إلى المفضلة: مهمة' })).toBeTruthy();
  });

  it('draws again when the person changes: the next person starts with none', async () => {
    render(<FavoriteToggle kind="goal" itemRef="G-1" title="هدف" />);
    fireEvent.click(screen.getByRole('button', { name: 'إضافة إلى المفضلة' }));
    expect(await screen.findByRole('button', { name: 'إزالة من المفضلة' })).toBeTruthy();
    act(() => setCurrentUser(USER_B));
    const next = await screen.findByRole('button', { name: 'إضافة إلى المفضلة' });
    expect(next.getAttribute('aria-pressed')).toBe('false');
  });

  it('is a 44px target', () => {
    const style = document.createElement('style');
    style.textContent = ['tokens.css', 'components.css', 'layout.css'].map((name) => readFileSync(join(styles, name), 'utf8')).join('\n');
    document.head.append(style);
    render(<FavoriteToggle kind="goal" itemRef="G-1" title="هدف" />);
    const star = screen.getByRole('button', { name: 'إضافة إلى المفضلة' });
    expect(getComputedStyle(star).getPropertyValue('min-block-size')).toBe('44px');
    expect(getComputedStyle(star).getPropertyValue('min-inline-size')).toBe('44px');
  });
});
