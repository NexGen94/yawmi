// @vitest-environment happy-dom
// The «الحساب» card of the settings (issue #66): the email of /v1/me, the sign-out, and for a
// signed-in person who is not the owner a quiet way to link the data from before accounts with a
// one-time code (POST /v1/auth/claim-owner), each refusal explained from X-Yawmi-Error.
import 'fake-indexeddb/auto';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forgetSupabaseToken, rememberSupabaseToken } from '../../src/auth/client';
import * as navigateModule from '../../src/lib/navigate';
import { ClaimDialog } from '../../src/pages/settings/ClaimDialog';
import { SessionSection } from '../../src/pages/settings/SessionSection';
import { kvSet } from '../../src/data/cache';
import { closeDb, enqueue, pending } from '../../src/sync/outbox';
import { currentUser, loadScope, setCurrentUser } from '../../src/sync/scope';
import { OWNER, tokenFor, USER_A } from '../helpers/tokens';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

let fetchMock: ReturnType<typeof vi.fn>;
let routes: Record<string, () => Response | Promise<Response>>;
let reload: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  routes = {
    '/v1/auth/claim-owner': () => new Response(null, { status: 204 }),
    '/v1/auth/logout': () => new Response(null, { status: 204 }),
    '/v1/auth/session': () => json({ access_token: tokenFor(OWNER), device_id: 'dev-owner', refresh_token: null }),
    '/v1/me': () => json({ id: OWNER, email: 'a@example.com', is_owner: true }),
  };
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route();
  });
  vi.stubGlobal('fetch', fetchMock);
  reload = vi.spyOn(navigateModule, 'reloadPage').mockImplementation(() => undefined);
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
    expect(within(card).getByRole('button', { name: 'ربط بيانات سابقة' })).toBeTruthy();
  });

  it('offers no link to the owner', () => {
    render(<SessionSection deviceName="متصفح الحاسوب" account={{ email: 'a@example.com', isOwner: true }} onLogout={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'ربط بيانات سابقة' })).toBeNull();
  });

  it('opens the dialog from the quiet entry', async () => {
    render(<SessionSection deviceName="متصفح الحاسوب" account={{ email: null, isOwner: false }} onLogout={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'ربط بيانات سابقة' }));
    expect(await screen.findByRole('dialog', { name: 'ربط بيانات سابقة' })).toBeTruthy();
  });
});

describe('the claim dialog', () => {
  const submit = async (code = 'ABCD2345'): Promise<HTMLElement> => {
    render(<ClaimDialog open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'ربط بيانات سابقة' });
    fireEvent.input(within(dialog).getByLabelText('كود الربط'), { target: { value: code } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'ربط' }));
    return dialog;
  };

  it.each([
    [403, undefined, 'الكود غير صالح أو منتهٍ. كود جديد يصدر لهذا الحساب عند الحاجة.'],
    [409, 'code_used', 'الكود استُخدم من قبل. كود جديد يصدر لهذا الحساب عند الحاجة.'],
    [409, 'owner_claimed', 'حساب المالك مربوط بحساب آخر من قبل، فلا يُربط بهذا الحساب.'],
    [409, 'account_has_data', 'في هذا الحساب بيانات، فلا يُربط بحساب المالك. الربط يكون من حساب فارغ.'],
    [409, 'account_changed', 'تغيّر الحساب أثناء الطلب. إعادة المحاولة متاحة.'],
    [429, undefined, 'محاولات كثيرة في وقت قصير. المحاولة ممكنة بعد قليل.'],
    [401, undefined, 'انتهت صلاحية الدخول. الربط يحتاج دخولاً جديداً.'],
  ])('HTTP %i %s', async (status, code, message) => {
    routes['/v1/auth/claim-owner'] = () => json({ detail: 'x' }, status, code ? { 'X-Yawmi-Error': code } : {});
    const dialog = await submit();
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toBe(message);
    expect(reload).not.toHaveBeenCalled();
  });

  it('sends the code with the Supabase token, never the Yawmi one', async () => {
    await submit(' abcd2345 ');
    await waitFor(() => expect(reload).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls.find(([input]) => String(input) === '/v1/auth/claim-owner') as [string, RequestInit];
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sb-access');
    expect(JSON.parse(String(init.body))).toEqual({ code: 'ABCD2345' });
  });

  it('on success ends the old device, exchanges a fresh session as the owner, carries the unsent events over, and reloads', async () => {
    setCurrentUser(USER_A);
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    await kvSet('device_id', 'dev-before-claim');
    await submit();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // Security review of PR 75, S6: the device of the account before the claim is logged out first.
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      '/v1/auth/claim-owner',
      '/v1/auth/logout',
      '/v1/auth/session',
      '/v1/me',
    ]);
    expect(currentUser()).toBe(OWNER);
    expect(await pending()).toBe(1);
    // ...and that account's database is gone from this browser, its device record with it.
    const names = (await indexedDB.databases()).map((db) => db.name);
    expect(names).not.toContain(`yawmi-user-${USER_A}`);
  });

  it('without a recent sign-in, explains it and leads to one that comes back here', () => {
    forgetSupabaseToken();
    render(<ClaimDialog open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'ربط بيانات سابقة' });
    expect(dialog.textContent).toContain('الربط يحتاج دخولاً حديثاً في هذه النافذة.');
    expect(within(dialog).getByRole('link', { name: 'الدخول من جديد' }).getAttribute('href')).toBe('/login?next=%2Fsettings%3Fclaim%3D1');
    expect(within(dialog).queryByLabelText('كود الربط')).toBeNull();
  });
});
