// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '../src/pages/home/index';
import { resetInstallForTests } from '../src/pages/home/install';
import { clearOutbox, closeDb } from '../src/sync/outbox';
import { eveningEntry, NOON_RIYADH, READ, routeFetch } from './helpers/today-fixtures';

// m14 (D-106): the install card never shows on entry. The device state goes idle, then offered after the first
// tick ever on this device, then dismissed. «تثبيت» appears only when the browser offered the prompt.

vi.mock('../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

let fetchMock: ReturnType<typeof vi.fn>;
const KEY = 'yawmi.install';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  resetInstallForTests();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  cleanup();
  await clearOutbox();
  closeDb();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const card = (): HTMLElement | null => screen.queryByRole('region', { name: /على الشاشة الرئيسية/ });

async function home(): Promise<void> {
  routeFetch(fetchMock, { habits: [READ], logs: [] });
  render(<HomePage />);
  await screen.findByText('0 من 1');
}

async function firstTick(): Promise<void> {
  const row = within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByText('القراءة').closest('li') as HTMLElement;
  fireEvent.click(within(row).getByRole('button', { pressed: false }));
  await waitFor(() => expect(card()).not.toBeNull());
}

describe('install card: when it shows', () => {
  it('never on entry, whatever the day', async () => {
    await home();
    expect(card()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('after the first tick ever on this device, in place, with the words of the offer', async () => {
    await home();
    await firstTick();
    const box = card() as HTMLElement;
    expect(box.textContent).toContain('سُجّلت أول عادة على هذا الجهاز');
    // it never claims «today»: the state lasts across days until the person answers
    expect(box.textContent).not.toContain('اليوم');
    expect(box.textContent).toContain('يعمل بلا اتصال');
    expect(localStorage.getItem(KEY)).toBe('offered');
  });

  it('is offered on the next visit too, until the person says «ليس الآن»', async () => {
    localStorage.setItem(KEY, 'offered');
    await home();
    expect(card()).not.toBeNull();
  });

  it('«ليس الآن» dismisses it, and it stays gone after a reload', async () => {
    await home();
    await firstTick();
    fireEvent.click(within(card() as HTMLElement).getByRole('button', { name: 'ليس الآن' }));
    expect(card()).toBeNull();
    expect(localStorage.getItem(KEY)).toBe('dismissed');
    cleanup();
    // the first tick is still queued on this device; the visit that follows starts from a day with nothing logged
    await clearOutbox();
    await home();
    expect(card()).toBeNull();
    // a later tick does not bring it back
    const row = within(screen.getByRole('region', { name: 'العادات المستحقة' })).getByText('القراءة').closest('li') as HTMLElement;
    fireEvent.click(await within(row).findByRole('button', { pressed: false }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(card()).toBeNull();
  });

  it('is never drawn when the app already runs standalone', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('display-mode: standalone') || query.includes('min-width'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      media: query,
    }));
    localStorage.setItem(KEY, 'offered');
    await home();
    expect(card()).toBeNull();
  });

  it('keeps the page rendering when storage throws (offered for this visit)', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await home();
    expect(card()).toBeNull();
    await firstTick();
    expect(card()).not.toBeNull();
  });
});

describe('install card: where it sits (nothing the person is mid-way through moves when it appears)', () => {
  const setWidth = (width: number): void => {
    window.innerWidth = width;
    window.dispatchEvent(new Event('resize'));
  };
  afterEach(() => setWidth(1024));
  const follows = (before: Element, after: Element): boolean => Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('on one column the card comes after the habit list, not between the next step and the list', async () => {
    setWidth(390);
    await home();
    await firstTick();
    const habits = document.querySelector('.home-habits') as HTMLElement;
    const install = document.querySelector('.home-install') as HTMLElement;
    expect(follows(document.querySelector('.home-next') as Element, habits)).toBe(true);
    expect(follows(habits, install)).toBe(true);
  });

  it('on the board it is its own row right after the habits, at every width (the grid adapts, the DOM does not)', async () => {
    for (const width of [390, 1200, 1920]) {
      setWidth(width);
      await home();
      await firstTick();
      const grid = document.querySelector('.home-grid') as HTMLElement;
      const children = [...grid.children]
        .filter((el) => el.childElementCount > 0)
        .map((el) => (el as HTMLElement).dataset.card ?? el.className.split(' ')[0]);
      expect(children.slice(0, 4), `at ${width}`).toEqual(['indicators', 'tasks', 'habits', 'home-install']);
      cleanup();
      // Each width starts as a fresh device: the tick above waits in the outbox and the card's state is kept, so
      // the next home would show the habit done and the card already offered (it only passed while the outbox was
      // read after the first paint).
      await clearOutbox();
      localStorage.removeItem(KEY);
      resetInstallForTests();
    }
  });
});

describe('install card: what it offers', () => {
  it('«كيف أثبّت؟» expands three steps in place (aria-expanded, aria-controls) and folds them again', async () => {
    localStorage.setItem(KEY, 'offered');
    await home();
    const how = within(card() as HTMLElement).getByRole('button', { name: 'كيف أثبّت؟' });
    expect(how.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(how);
    expect(how.getAttribute('aria-expanded')).toBe('true');
    const steps = document.getElementById(how.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(steps.querySelectorAll('li')).toHaveLength(3);
    fireEvent.click(how);
    expect(how.getAttribute('aria-expanded')).toBe('false');
  });

  it('gives «ليس الآن» the same visual weight as «كيف أثبّت؟» (the same button class)', async () => {
    localStorage.setItem(KEY, 'offered');
    await home();
    const box = card() as HTMLElement;
    const a = within(box).getByRole('button', { name: 'كيف أثبّت؟' });
    const b = within(box).getByRole('button', { name: 'ليس الآن' });
    expect(a.className).toBe(b.className);
  });

  it('shows «تثبيت» only after the browser fires beforeinstallprompt, and it calls prompt()', async () => {
    localStorage.setItem(KEY, 'offered');
    await home();
    expect(within(card() as HTMLElement).queryByRole('button', { name: 'تثبيت' })).toBeNull();
    const prompt = vi.fn(async () => undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    window.dispatchEvent(event);
    const install = await within(card() as HTMLElement).findByRole('button', { name: 'تثبيت' });
    fireEvent.click(install);
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('gives «تثبيت», «كيف أثبّت؟» and «ليس الآن» one and the same weight, none of them primary', async () => {
    localStorage.setItem(KEY, 'offered');
    await home();
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => undefined), userChoice: Promise.resolve({ outcome: 'dismissed' }) }),
    );
    const box = card() as HTMLElement;
    await within(box).findByRole('button', { name: 'تثبيت' });
    const classes = [...box.querySelectorAll('.install-acts button')].map((b) => b.className);
    expect(classes).toHaveLength(3);
    expect(new Set(classes).size).toBe(1);
    expect(classes[0]).not.toContain('btn-primary');
  });

  it('keeps at most one primary button on the page once the offer shows, and none after a closed day', async () => {
    localStorage.setItem(KEY, 'offered');
    await home();
    window.dispatchEvent(
      Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => undefined), userChoice: Promise.resolve({ outcome: 'dismissed' }) }),
    );
    await within(card() as HTMLElement).findByRole('button', { name: 'تثبيت' });
    expect(document.querySelectorAll('main .btn-primary, .btn-primary')).toHaveLength(1);
    cleanup();
    routeFetch(fetchMock, { habits: [READ], logs: [], journal: [eveningEntry()] });
    render(<HomePage />);
    await screen.findByText('0 من 1');
    await within(card() as HTMLElement).findByRole('button', { name: 'تثبيت' });
    expect(document.querySelectorAll('.btn-primary')).toHaveLength(0);
  });
});
