// @vitest-environment happy-dom
// The «الحساب» card of the settings (issue #66): the email of /v1/me and the sign-out. No account
// is offered a way to take over earlier data (W2): the owner's data is linked on the server by the
// operator, so the card has no link entry, no dialog and no call to a claim route.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetSupabaseToken, rememberSupabaseToken } from '../../src/auth/client';
import { SessionSection } from '../../src/pages/settings/SessionSection';
import { closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

let fetchMock: ReturnType<typeof vi.fn>;
let routes: Record<string, () => Response | Promise<Response>>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  routes = {};
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route();
  });
  vi.stubGlobal('fetch', fetchMock);
  rememberSupabaseToken('sb-access', Date.now() + 3_600_000);
});

afterEach(() => {
  closeDb();
  forgetSupabaseToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  loadScope();
});

describe('the account card', () => {
  it('shows the email of the account and the sign-out', () => {
    render(<SessionSection deviceName="متصفح الحاسوب" account={{ email: 'a@example.com', isOwner: false }} onLogout={vi.fn()} />);
    const card = screen.getByRole('region', { name: 'الحساب' });
    expect(within(card).getByText('a@example.com').closest('[dir="ltr"]')).not.toBeNull();
    expect(within(card).getByRole('button', { name: 'خروج' })).toBeTruthy();
  });

  it.each([false, true])('offers no way to link or claim earlier data (owner: %s)', (isOwner) => {
    render(<SessionSection deviceName="متصفح الحاسوب" account={{ email: 'a@example.com', isOwner }} onLogout={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'ربط بيانات سابقة' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the sign-out working with no claim dialog around it', async () => {
    const onLogout = vi.fn(async () => undefined);
    render(<SessionSection deviceName="متصفح الحاسوب" account={{ email: null, isOwner: false }} onLogout={onLogout} />);
    fireEvent.click(screen.getByRole('button', { name: 'خروج' }));
    await waitFor(() => expect(onLogout).toHaveBeenCalledTimes(1));
  });
});
