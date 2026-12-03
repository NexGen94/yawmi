// @vitest-environment happy-dom
// «الخصوصية وبياناتي» in the settings (W15, S5): export, the AI consent link, the legal links and the
// account deletion with its own dialog (no window.confirm). fetch is stubbed.
import 'fake-indexeddb/auto';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hasAccessToken } from '../../src/api/auth';
import { readCache, writeCache } from '../../src/data/cache';
import { PrivacySection } from '../../src/pages/settings/PrivacySection';
import { closeDb } from '../../src/sync/outbox';
import { loadScope } from '../../src/sync/scope';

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
    await writeCache('settings', { x: 1 });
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
    await writeCache('settings', { x: 1 });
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
});
