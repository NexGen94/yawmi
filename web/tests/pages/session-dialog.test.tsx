// @vitest-environment happy-dom
// R-handover m-7: signing out with unsent events asked through window.confirm (the browser's own
// English «OK»/«Cancel»). The settings card now asks in the app's Dialog.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionSection } from '../../src/pages/settings/SessionSection';
import { closeDb, enqueue, pending } from '../../src/sync/outbox';

let fetchMock: ReturnType<typeof vi.fn>;
const logoutCalls = (): unknown[] => fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/auth/logout');

beforeEach(async () => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  window.confirm = vi.fn();
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === '/v1/auth/logout') return new Response(null, { status: 204 });
    throw new TypeError('Failed to fetch'); // the flush cannot send
  });
  vi.stubGlobal('fetch', fetchMock);
  await enqueue('habit_logged', { habit_code: 'h1', status: 'done' });
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
});

describe('SessionSection: unsent events', () => {
  it('asks in the app dialog, and «إلغاء» keeps the session and the queue', async () => {
    render(<SessionSection deviceName="متصفح الحاسوب" />);
    fireEvent.click(screen.getByRole('button', { name: 'خروج' }));
    const dialog = await screen.findByRole('dialog', { name: 'تسجيلات لم تُرسَل' });
    expect(dialog.textContent).toContain('في الطابور تسجيل واحد لم يُرسَل. يبقى محفوظاً لهذا الحساب على هذا الجهاز، ويُرسَل بعد الدخول التالي.');
    expect(window.confirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(logoutCalls()).toHaveLength(0);
    expect(await pending()).toBe(1);
  });

  it('«الخروج» signs out and keeps the queue for the next sign-in (#66: was «الخروج والحذف», which emptied it)', async () => {
    render(<SessionSection deviceName="متصفح الحاسوب" />);
    fireEvent.click(screen.getByRole('button', { name: 'خروج' }));
    await screen.findByRole('dialog', { name: 'تسجيلات لم تُرسَل' });
    fireEvent.click(screen.getByRole('button', { name: 'الخروج' }));
    await waitFor(() => expect(logoutCalls()).toHaveLength(1));
    // The logout has ended (it navigates last), and the event is still queued.
    await waitFor(() => expect(location.pathname).toBe('/login'));
    expect(await pending()).toBe(1);
  });
});
