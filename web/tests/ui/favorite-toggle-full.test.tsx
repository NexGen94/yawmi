// @vitest-environment happy-dom
// V3-02 review: the star of a full list. Its own file: the module keeps the list in memory, and these tests need a
// page that has not read it yet (a fresh load), which an earlier test in the same file would have spoilt.
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { kvSet } from '../../src/data/cache';
import { getFavorites, isFavorite, MAX_FAVORITES, restoreFavorites } from '../../src/data/favorites';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { FavoriteToggle } from '../../src/ui/FavoriteToggle';
import { USER_A } from '../helpers/tokens';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  setCurrentUser(USER_A);
});

afterEach(() => {
  cleanup();
  closeDb();
  localStorage.clear();
  loadScope();
});

describe('the star of a full list', () => {
  it('a full list refuses the star beside it, in words, and drops none (the page is fresh: the list is read after the press)', async () => {
    await kvSet(
      'favorites',
      Array.from({ length: MAX_FAVORITES }, (_, i) => ({ kind: 'task', ref: `t${i + 1}`, title: `مهمة ${i + 1}` })),
    );
    render(<FavoriteToggle kind="goal" itemRef="G-51" title="هدف" />);
    const note = screen.getByRole('status');
    expect(note.textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة إلى المفضلة' }));
    await waitFor(() => expect(note.textContent).toBe('المفضلة ممتلئة (50). تتّسع لغيرها بعد إزالة بعضها'));
    expect(screen.getByRole('button', { name: 'إضافة إلى المفضلة' }).getAttribute('aria-pressed')).toBe('false');
    await restoreFavorites();
    expect(getFavorites()).toHaveLength(MAX_FAVORITES);
    expect(isFavorite('task', 't50')).toBe(true);
    expect(isFavorite('goal', 'G-51')).toBe(false);

    // the refusal is about that press: the next one clears it before it answers again
    fireEvent.click(screen.getByRole('button', { name: 'إضافة إلى المفضلة' }));
    await waitFor(() => expect(note.textContent).toBe(''));
    await waitFor(() => expect(note.textContent).not.toBe(''));
  });
});
