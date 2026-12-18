// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kvSet, scopeTicket, writeCache } from '../../src/data/cache';
import SettingsPage from '../../src/pages/settings/index';
import { settingsQueryKey } from '../../src/settings/data';
import { type SectionId, sectionAnchor, sectionFromQuery } from '../../src/pages/settings/sections';
import { closeDb } from '../../src/sync/outbox';
import { SETTINGS, withIndicators } from '../helpers/indicator-fixtures';

let scrolled: Element[];
let scrollOptions: unknown[];

beforeEach(async () => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  vi.stubGlobal('fetch', vi.fn());
  withIndicators(fetch as ReturnType<typeof vi.fn>, {});
  await kvSet('device_id', 'dev-1');
  await kvSet('device_name', 'متصفح الحاسوب');
  scrolled = [];
  scrollOptions = [];
  Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
    scrolled.push(this);
    scrollOptions.push(options);
  };
});

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
  closeDb();
  vi.unstubAllGlobals();
});

async function openAt(search: string): Promise<void> {
  history.replaceState(null, '', `/settings${search}`);
  render(<SettingsPage />);
  await screen.findByRole('region', { name: 'رسالتي ورؤيتي' });
}

describe('sectionFromQuery', () => {
  it('reads a known section and nothing else', () => {
    expect(sectionFromQuery('?section=profile')).toBe('profile');
    expect(sectionFromQuery('?x=1&section=ai-style')).toBe('ai-style');
    expect(sectionFromQuery('?section=xyz')).toBeNull();
    expect(sectionFromQuery('')).toBeNull();
    expect(sectionFromQuery('?section=')).toBeNull();
  });

  it('the anchor of a section is settings- and its id', () => {
    expect(sectionAnchor('day-reminders')).toBe('settings-day-reminders');
  });
});

describe('/settings?section=', () => {
  it('scrolls to and focuses the section heading', async () => {
    await openAt('?section=profile');
    const card = document.getElementById('settings-profile') as HTMLElement;
    expect(card).not.toBeNull();
    await waitFor(() => expect(scrolled).toContain(card));
    const heading = card.querySelector('h2') as HTMLElement;
    expect(heading.textContent).toBe('رسالتي ورؤيتي');
    await waitFor(() => expect(document.activeElement).toBe(heading));
    // Once: the page being drawn again does not pull the person back.
    expect(scrolled.filter((el) => el === card)).toHaveLength(1);
  });

  it('with &field=mission the focus goes into the field «رسالتي» itself (the edit link of «رسالتي ورؤيتي»)', async () => {
    await openAt('?section=profile&field=mission');
    const card = document.getElementById('settings-profile') as HTMLElement;
    await waitFor(() => expect(scrolled).toContain(card));
    await waitFor(() => expect(document.activeElement).toBe(within(card).getByLabelText('رسالتي')));
  });

  it('every section of the list is a card with its own anchor', async () => {
    const ids: SectionId[] = [
      'profile', 'notifications', 'day-reminders', 'rest-day', 'weekly-review', 'display', 'calendar', 'targets', 'ai', 'ai-style', 'session', 'privacy',
    ];
    await openAt('');
    for (const id of ids) {
      const card = document.getElementById(sectionAnchor(id));
      expect(card, id).not.toBeNull();
      expect(card?.querySelector('h2'), id).not.toBeNull();
    }
  });

  it('has no shortcuts section any more (D-171): the old address opens at the top without error', async () => {
    await openAt('?section=shortcuts');
    await screen.findByRole('region', { name: 'الحساب' });
    expect(document.getElementById('settings-shortcuts')).toBeNull();
    expect(scrolled).toEqual([]);
  });

  it('unknown section opens at the top without error', async () => {
    await openAt('?section=xyz');
    await screen.findByRole('region', { name: 'الحساب' });
    expect(scrolled).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });

  it('scrolls without motion when the person prefers reduced motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
    await openAt('?section=privacy');
    await waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrollOptions[0]).toMatchObject({ behavior: 'auto' });
  });

  it('scrolls once also when the page shows the saved copy, offline', async () => {
    await writeCache(settingsQueryKey, SETTINGS, scopeTicket());
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    (fetch as ReturnType<typeof vi.fn>).mockReset();
    (fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new TypeError('Failed to fetch'));
    try {
      history.replaceState(null, '', '/settings?section=privacy');
      render(<SettingsPage />);
      await screen.findByRole('heading', { level: 1, name: 'الإعدادات' });
      await screen.findByText(/بلا اتصال/);
      const card = document.getElementById('settings-privacy') as HTMLElement;
      await waitFor(() => expect(scrolled).toContain(card));
      expect(scrolled.filter((el) => el === card)).toHaveLength(1);
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    }
  });
});
