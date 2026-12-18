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

// V3-09 criterion 2: the page is four groups, with an index of them beside the cards on a desktop (sticky, 240px) and
// a row of tabs above them on a phone. Each group has a heading; the index takes the person to it.
describe('the index of the four groups', () => {
  const GROUPS = ['أنا', 'التذكيرات والراحة', 'الذكاء', 'الجهاز والعرض والخصوصية'];

  it('names the four groups, in order, and each is a region named by its heading', async () => {
    await openAt('');
    const nav = screen.getByRole('navigation', { name: 'أقسام الإعدادات' });
    const items = [...nav.querySelectorAll('button')];
    expect(items.map((b) => b.textContent?.trim())).toEqual(GROUPS);
    for (const name of GROUPS) expect(screen.getByRole('heading', { level: 2, name })).toBeTruthy();
    // the sections sit in their group
    const reminders = document.getElementById('settings-group-remind') as HTMLElement;
    expect(reminders.querySelector('#settings-rest-day')).not.toBeNull();
    expect(reminders.querySelector('#settings-weekly-review')).not.toBeNull();
    expect(document.getElementById('settings-group-me')?.querySelector('#settings-profile')).not.toBeNull();
    expect(document.getElementById('settings-group-device')?.querySelector('#settings-privacy')).not.toBeNull();
  });

  it('a group of the index is brought into view, its heading takes the focus, and it is the current one', async () => {
    await openAt('');
    const nav = screen.getByRole('navigation', { name: 'أقسام الإعدادات' });
    const ai = [...nav.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'الذكاء') as HTMLButtonElement;
    ai.click();
    const heading = screen.getByRole('heading', { level: 2, name: 'الذكاء' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(scrolled).toContain(document.getElementById('settings-group-ai'));
    expect(ai.getAttribute('aria-current')).toBe('true');
  });

  it('a link to a section marks its group as the current one', async () => {
    await openAt('?section=weekly-review');
    const nav = screen.getByRole('navigation', { name: 'أقسام الإعدادات' });
    const current = (): string[] => [...nav.querySelectorAll('[aria-current="true"]')].map((b) => b.textContent?.trim() ?? '');
    await waitFor(() => expect(current()).toEqual(['التذكيرات والراحة']));
  });

  it('a group not drawn (the settings could not be read) is not offered by the index', async () => {
    const mock = fetch as ReturnType<typeof vi.fn>;
    const served = mock.getMockImplementation() as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    mock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = (input instanceof Request ? input.method : init?.method) ?? 'GET';
      if (method === 'GET' && new URL(url, 'http://x').pathname === '/v1/settings') return new Response('{}', { status: 500 });
      return served(input, init);
    });
    history.replaceState(null, '', '/settings');
    render(<SettingsPage />);
    await screen.findByRole('button', { name: 'إعادة قراءة الإعدادات' });
    const nav = screen.getByRole('navigation', { name: 'أقسام الإعدادات' });
    expect(document.getElementById('settings-group-ai')).toBeNull();
    expect([...nav.querySelectorAll('button')].map((b) => b.textContent?.trim())).not.toContain('الذكاء');
  });

  it('a link to a section still opens it inside its group', async () => {
    await openAt('?section=weekly-review');
    await waitFor(() => expect(scrolled).toContain(document.getElementById('settings-weekly-review')));
  });
});
