// @vitest-environment happy-dom
// The sheet of «تخصيص الرئيسية» is a chunk of its own (V2-P2): when its code cannot be fetched the page says so next
// to the button, with a retry that asks again, and no unhandled rejection is raised.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomePage from '../../src/pages/home/index';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';
import { NOON_RIYADH, routeFetch } from '../helpers/today-fixtures';

const gate = vi.hoisted(() => ({ failures: 0 }));
vi.mock('../../src/pages/home/CustomizeSheet', async (original) => {
  if (gate.failures > 0) {
    gate.failures -= 1;
    throw new Error('chunk load failed');
  }
  return original();
});
vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_RIYADH));
  const fetchMock = vi.fn();
  routeFetch(fetchMock, {});
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await clearOutbox();
  closeDb();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  loadScope();
});

describe('home: the sheet whose code cannot be fetched', () => {
  it('says so next to the button, with a retry that asks again, and raises no unhandled rejection', async () => {
    gate.failures = 1;
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    render(<HomePage />);
    await screen.findByRole('region', { name: 'العادات المستحقة' });
    fireEvent.click(screen.getByRole('button', { name: 'تخصيص الرئيسية' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('تعذّر فتح التخصيص');
    expect(screen.queryByRole('dialog', { name: 'تخصيص الرئيسية' })).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByRole('dialog', { name: 'تخصيص الرئيسية' })).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });
});
