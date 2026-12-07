// @vitest-environment happy-dom
// «الخصوصية وبياناتي» in the settings (W15, S5): export, the AI consent link, the legal links and the
// account deletion with its own dialog (no window.confirm). fetch is stubbed.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hasAccessToken, setAccessToken } from '../../src/api/auth';
import { installUnauthorizedWipe } from '../../src/data/session';
import { readCache, scopeTicket, writeCache } from '../../src/data/cache';
import { PrivacySection } from '../../src/pages/settings/PrivacySection';
import { closeDb } from '../../src/sync/outbox';
import { loadScope, setCurrentUser } from '../../src/sync/scope';
import { enqueue, listPending } from '../../src/sync/outbox';
import { tokenFor, USER_A } from '../helpers/tokens';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

let fetchMock: ReturnType<typeof vi.fn>;
let routes: Record<string, () => Response | Promise<Response>>;
const saved: string[] = [];

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  routes = {};
  saved.length = 0;
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected ${String(input)}`);
    return route();
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('confirm', () => {
    throw new Error('window.confirm is English and forbidden here');
  });
  URL.createObjectURL = vi.fn(() => 'blob:export');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
});

afterEach(() => {
  closeDb();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const exportReply = (): Response =>
  json({ format: 'yawmi-export' }, 200, { 'Content-Disposition': 'attachment; filename="yawmi-export-2026-12-03.json"' });

describe('the section', () => {
  it('is always on the page, with the two legal links and the way to the AI consent', () => {
    render(<PrivacySection online={false} />);
    expect(screen.getByRole('heading', { name: 'الخصوصية وبياناتي' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /سياسة الخصوصية/ }).getAttribute('href')).toBe('/privacy');
    expect(screen.getByRole('link', { name: /شروط الاستخدام/ }).getAttribute('href')).toBe('/terms');
    expect(screen.getByRole('link', { name: /الموافقة/ }).getAttribute('href')).toBe('#settings-ai');
    // offline: the delete entry is visible, never hidden, and says what it needs
    expect((screen.getByRole('button', { name: 'حذف الحساب' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'تصدير البيانات' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText('يحتاج اتصالاً').length).toBeGreaterThan(0);
  });

  it('points to the AI card only while that card is on the page', () => {
    render(<PrivacySection online aiCard={false} />);
    expect(screen.queryByRole('link', { name: /الموافقة/ })).toBeNull(); // the anchor would lead nowhere
    expect(screen.getByRole('heading', { name: 'الذكاء الاصطناعي' })).toBeTruthy(); // the group stays, with its promise
    expect(document.body.textContent).toContain('لا يُرسل شيء إلى مزوّد الذكاء الاصطناعي دون موافقة');
  });
});

describe('the export button', () => {
  it('downloads the file and says it is done', async () => {
    routes['/v1/export'] = exportReply;
    render(<PrivacySection online />);
    fireEvent.click(screen.getByRole('button', { name: 'تصدير البيانات' }));
    await waitFor(() => expect(screen.getByText(/تم إنشاء الملف/)).toBeTruthy());
    expect(saved).toEqual(['yawmi-export-2026-12-03.json']);
  });

  it('shows a loading state, and does not start a second export meanwhile', async () => {
    let release: (r: Response) => void = () => undefined;
    routes['/v1/export'] = () => new Promise<Response>((resolve) => (release = resolve));
    render(<PrivacySection online />);
    fireEvent.click(screen.getByRole('button', { name: 'تصدير البيانات' }));
    const busy = await screen.findByRole('button', { name: /جارٍ التصدير/ });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    await act(async () => release(exportReply()));
    await waitFor(() => expect(screen.getByText(/تم إنشاء الملف/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the error with a retry, and the retry works', async () => {
    routes['/v1/export'] = () => json({ detail: 'x' }, 500);
    render(<PrivacySection online />);
    fireEvent.click(screen.getByRole('button', { name: 'تصدير البيانات' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('تعذّر تصدير البيانات الآن');
    routes['/v1/export'] = exportReply;
    fireEvent.click(within(alert).getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() => expect(screen.getByText(/تم إنشاء الملف/)).toBeTruthy());
  });

  it('offline: the button waits, with the reason beside it, and nothing is requested', () => {
    render(<PrivacySection online={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'تصدير البيانات' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the deletion', () => {
  const open = async (): Promise<HTMLElement> => {
    fireEvent.click(screen.getByRole('button', { name: 'حذف الحساب' }));
    return screen.findByRole('dialog');
  };

  it('explains what goes and what stays in backups, and points to the export first', async () => {
    render(<PrivacySection online />);
    const dialog = await open();
    const text = dialog.textContent ?? '';
    expect(text).toContain('كل بيانات الحساب');
    expect(text).toContain('النسخ الاحتياطية');
    expect(within(dialog).getByRole('button', { name: 'تصدير البيانات أولاً' })).toBeTruthy();
    // a neutral decline: no shaming
    expect(within(dialog).getByRole('button', { name: 'إلغاء' })).toBeTruthy();
    expect(text).not.toMatch(/ستندم|هل أنت متأكد/);
  });

  it('needs the typed word before the confirm button works', async () => {
    render(<PrivacySection online />);
    const dialog = await open();
    const confirmButton = within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);
    const field = within(dialog).getByLabelText(/كتابة كلمة/) as HTMLInputElement;
    fireEvent.input(field, { target: { value: 'حذ' } });
    expect(confirmButton.disabled).toBe(true);
    fireEvent.input(field, { target: { value: 'حذف' } });
    expect(confirmButton.disabled).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cancel does nothing: no request, the dialog closes, the word is forgotten', async () => {
    render(<PrivacySection online />);
    let dialog = await open();
    fireEvent.input(within(dialog).getByLabelText(/كتابة كلمة/), { target: { value: 'حذف' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
    dialog = await open();
    expect((within(dialog).getByLabelText(/كتابة كلمة/) as HTMLInputElement).value).toBe('');
  });

  it('on success it wipes this browser, signs out and leaves for the deleted page', async () => {
    routes['/v1/account/delete'] = () => json({ status: 'done', message: 'حُذف الحساب' });
    await writeCache('settings', { x: 1 }, scopeTicket());
    localStorage.setItem('yawmi-sb-auth-token', '{"r":"s"}');
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await open();
    fireEvent.input(within(dialog).getByLabelText(/كتابة كلمة/), { target: { value: 'حذف' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('done'));
    expect(await readCache('settings')).toBeUndefined();
    expect(localStorage.getItem('yawmi-sb-auth-token')).toBeNull();
    expect(hasAccessToken()).toBe(false);
  });

  it('a pending identity step still ends here, and the page is told which outcome it was', async () => {
    routes['/v1/account/delete'] = () => json({ status: 'pending_identity', message: 'تبقى خطوة' }, 202);
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await open();
    fireEvent.input(within(dialog).getByLabelText(/كتابة كلمة/), { target: { value: 'حذف' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('pending_identity'));
  });

  it('a refusal leaves everything as it was and shows the reason in the dialog', async () => {
    routes['/v1/account/delete'] = () => json({ detail: 'هذا الحساب لا يُحذف من داخل التطبيق' }, 409);
    await writeCache('settings', { x: 1 }, scopeTicket());
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await open();
    fireEvent.input(within(dialog).getByLabelText(/كتابة كلمة/), { target: { value: 'حذف' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('لا يُحذف من داخل التطبيق');
    expect(leave).not.toHaveBeenCalled();
    expect(await readCache('settings')).toBeDefined();
  });

  const fill = async (): Promise<HTMLElement> => {
    const dialog = await open();
    fireEvent.input(within(dialog).getByLabelText(/كتابة كلمة/), { target: { value: 'حذف' } });
    return dialog;
  };

  it('the export from inside the dialog reports its progress and result inside the dialog', async () => {
    let release: (r: Response) => void = () => undefined;
    routes['/v1/export'] = () => new Promise<Response>((resolve) => (release = resolve));
    render(<PrivacySection online />);
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تصدير البيانات أولاً' }));
    expect(await within(dialog).findByText(/جارٍ التصدير/)).toBeTruthy();
    await act(async () => release(exportReply()));
    expect(await within(dialog).findByText(/تم إنشاء الملف/)).toBeTruthy();
    const region = within(dialog).getByText(/تم إنشاء الملف/).closest('[aria-live]');
    expect(region).not.toBeNull(); // announced to a screen reader from inside the modal
  });

  it('a failed export from inside the dialog shows the error and a retry inside the dialog', async () => {
    routes['/v1/export'] = () => json({ detail: 'x' }, 500);
    render(<PrivacySection online />);
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تصدير البيانات أولاً' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('تعذّر تصدير البيانات الآن');
    expect(within(alert).getByRole('button', { name: 'إعادة المحاولة' })).toBeTruthy();
  });

  // The server commits the deletion before it answers. A lost reply, a 5xx or a 401 after the request
  // went out may therefore mean the account is already being deleted: nothing here says "nothing was
  // deleted", and nothing on this browser is wiped on a guess.
  it.each([
    ['a lost reply', () => fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))],
    ['a 500', () => (routes['/v1/account/delete'] = () => json({ detail: 'x' }, 500))],
  ])('%s: says the outcome is unknown, wipes nothing, and leaves a retry', async (_name, arrange) => {
    arrange();
    await writeCache('settings', { x: 1 }, scopeTicket());
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('قد يكون بدأ');
    expect(alert.textContent).not.toContain('لم يُحذف شيء');
    expect(leave).not.toHaveBeenCalled();
    expect(await readCache('settings')).toBeDefined();
    expect((within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a retry that meets a 401 means the session is gone because the account is: it wipes and leaves', async () => {
    let calls = 0;
    routes['/v1/account/delete'] = () => (++calls === 1 ? json({ detail: 'x' }, 500) : json({ detail: 'x' }, 401));
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    await writeCache('settings', { x: 1 }, scopeTicket());
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await within(dialog).findByRole('alert');
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('unknown'));
    expect(await readCache('settings')).toBeUndefined();
  });

  it('a first 401 is unknown too: it wipes nothing yet', async () => {
    routes['/v1/account/delete'] = () => json({ detail: 'x' }, 401);
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('قد يكون بدأ');
    expect(leave).not.toHaveBeenCalled();
  });

  it('a retry after the scope ended still deletes the database of the person who asked, with the app unauthorized listener installed', async () => {
    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A)); // the session is the person's own (the request is pinned to them)
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    expect((await indexedDB.databases()).map((d) => d.name)).toContain(`yawmi-user-${USER_A}`);
    const stop = installUnauthorizedWipe(); // as the app installs it: a refused refresh ends the scope
    let calls = 0;
    routes['/v1/account/delete'] = () => (++calls === 1 ? json({ detail: 'x' }, 500) : json({ detail: 'x' }, 401));
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await within(dialog).findByRole('alert');
    setCurrentUser(null); // the scope ended meanwhile (a late 401 elsewhere)
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await waitFor(() => expect(leave).toHaveBeenCalledWith('unknown'));
    stop();
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(`yawmi-user-${USER_A}`);
  });
  // A refresh that fails without condemning the session (a 503, a timeout, another tab holding the lock)
  // says nothing about the account: the delete request never reached the server, or came back refused.
  // It is never read as "the session is gone because the account is", on the first attempt or the retry.
  const refreshDown = (): void => {
    routes['/v1/account/delete'] = () => json({ detail: 'x' }, 401); // the access token expired: refused, nothing ran
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 503);
  };

  it('a refresh that fails with 503 on the first attempt: unknown, nothing wiped, no deleted page', async () => {
    refreshDown();
    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A)); // the session is the person's own (the request is pinned to them)
    await writeCache('settings', { x: 1 }, scopeTicket());
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toContain('قد يكون بدأ');
    expect(alert.textContent).not.toContain('لم يُحذف شيء');
    expect(leave).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('تم حذف الحساب');
    expect(await readCache('settings')).toBeDefined();
    expect(await listPending()).toHaveLength(1);
    expect((within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('two clicks during an outage (the refresh fails twice) never lead to the deleted page or a wipe', async () => {
    refreshDown();
    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A)); // the session is the person's own (the request is pinned to them)
    await writeCache('settings', { x: 1 }, scopeTicket());
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await within(dialog).findByRole('alert');
    const refreshCalls = (): number => fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/auth/refresh').length;
    const before = refreshCalls();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await waitFor(() => expect(refreshCalls()).toBeGreaterThan(before));
    await within(dialog).findByRole('alert');
    expect(leave).not.toHaveBeenCalled();
    expect(await readCache('settings')).toBeDefined();
    expect(await listPending()).toHaveLength(1);
    expect(document.body.textContent).not.toContain('تم حذف الحساب');
  });

  it('a retry whose refresh fails after a first 500 still does not mean the account is gone', async () => {
    let calls = 0;
    routes['/v1/account/delete'] = () => (++calls === 1 ? json({ detail: 'x' }, 500) : json({ detail: 'x' }, 401));
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 503);
    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A)); // the session is the person's own (the request is pinned to them)
    await writeCache('settings', { x: 1 }, scopeTicket());
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await within(dialog).findByRole('alert');
    // the access token expired meanwhile and the refresh endpoint is down: the retry cannot even be sent
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input) === '/v1/auth/refresh')).toBe(true));
    await within(dialog).findByRole('alert');
    expect(leave).not.toHaveBeenCalled();
    expect(await readCache('settings')).toBeDefined();
    expect(await listPending()).toHaveLength(1);
    expect(document.body.textContent).not.toContain('تم حذف الحساب');
  });

  it('a session that is refused twice, with no request that may have deleted anything, is not "the account is gone"', async () => {
    routes['/v1/account/delete'] = () => json({ detail: 'x' }, 401);
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
    await writeCache('settings', { x: 1 }, scopeTicket());
    const leave = vi.fn();
    render(<PrivacySection online leave={leave} />);
    const dialog = await fill();
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await within(dialog).findByRole('alert');
    fireEvent.click(within(dialog).getByRole('button', { name: 'حذف الحساب نهائياً' }));
    await waitFor(() => expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/auth/refresh').length).toBeGreaterThan(1));
    await within(dialog).findByRole('alert');
    expect(leave).not.toHaveBeenCalled();
    expect(await readCache('settings')).toBeDefined();
  });
});
