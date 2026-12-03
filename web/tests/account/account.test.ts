// @vitest-environment happy-dom
// The account requests (W15): the export download and the deletion, and what the browser forgets once
// the account is gone. fetch is stubbed; no module is mocked.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { downloadExport, ExportError, requestDeletion, DeletionError } from '../../src/account/api';
import { wipeAfterDeletion } from '../../src/account/wipe';
import { hasAccessToken } from '../../src/api/auth';
import { forgetSupabaseToken, rememberSupabaseToken, supabaseAccessToken } from '../../src/auth/client';
import { readCache, writeCache } from '../../src/data/cache';
import { DRAFT_PREFIX, draftKeys } from '../../src/data/drafts';
import { closeDb, enqueue, listPending, listQuarantined } from '../../src/sync/outbox';
import { currentUser, loadScope, setCurrentUser } from '../../src/sync/scope';
import { USER_A } from '../helpers/tokens';

vi.mock('@supabase/auth-js', () => ({ GoTrueClient: class {} }));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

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
});

afterEach(() => {
  closeDb();
  forgetSupabaseToken();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the export download', () => {
  it('returns the file and the name the server gave it', async () => {
    routes['/v1/export'] = () =>
      json({ format: 'yawmi-export', version: 1 }, 200, {
        'Content-Disposition': 'attachment; filename="yawmi-export-2026-12-03.json"',
      });
    const file = await downloadExport();
    expect(file.filename).toBe('yawmi-export-2026-12-03.json');
    expect(file.blob.type).toContain('json');
    expect(JSON.parse(await file.blob.text())).toEqual({ format: 'yawmi-export', version: 1 });
  });

  it('falls back to a plain name when the header is missing or odd', async () => {
    routes['/v1/export'] = () => json({}, 200, { 'Content-Disposition': 'attachment; filename="../../x"' });
    expect((await downloadExport()).filename).toBe('yawmi-export.json');
  });

  it.each([
    [500, 'تعذّر تصدير البيانات الآن. إعادة المحاولة متاحة.'],
    [401, 'انتهت الجلسة. الدخول من جديد يتيح التصدير.'],
  ])('says in Arabic why a %i answer failed', async (status, message) => {
    routes['/v1/export'] = () => json({ detail: 'x' }, status);
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401); // the session cannot be recovered
    await expect(downloadExport()).rejects.toMatchObject({ name: 'ExportError', message });
  });

  it('says it needs a connection when there is none', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(downloadExport()).rejects.toBeInstanceOf(ExportError);
    await expect(downloadExport()).rejects.toMatchObject({ offline: true });
  });
});

describe('the deletion request', () => {
  it('sends the confirmation and returns the outcome', async () => {
    let body: unknown;
    fetchMock.mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return json({ status: 'pending_identity', message: 'تبقى خطوة أخيرة' }, 202);
    });
    expect(await requestDeletion()).toEqual({ status: 'pending_identity', message: 'تبقى خطوة أخيرة' });
    expect(body).toEqual({ confirm: true });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/v1/account/delete');
  });

  it('an owner account is refused with the server words', async () => {
    routes['/v1/account/delete'] = () => json({ detail: 'هذا الحساب لا يُحذف من داخل التطبيق' }, 409);
    await expect(requestDeletion()).rejects.toMatchObject({
      name: 'DeletionError',
      message: 'هذا الحساب لا يُحذف من داخل التطبيق',
    });
  });

  it('a network failure leaves the account alone and says so', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const error = await requestDeletion().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeletionError);
    expect((error as DeletionError).message).toContain('لم يُحذف شيء');
  });
});

describe('after the account is deleted', () => {
  it('this browser forgets the person: caches, drafts, queue, quarantine, scope, tokens', async () => {
    setCurrentUser(USER_A);
    await writeCache('settings', { x: 1 });
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    localStorage.setItem(`${DRAFT_PREFIX}journal-morning`, 'نص خاص');
    rememberSupabaseToken('sb-access', Date.now() + 3_600_000);
    localStorage.setItem('yawmi-sb-auth-token', '{"refresh":"secret"}');
    localStorage.setItem('yawmi-sb-code-verifier', 'v');
    localStorage.setItem('unrelated', 'kept');
    expect(await listPending()).toHaveLength(1);

    await wipeAfterDeletion();

    expect(await readCache('settings')).toBeUndefined();
    expect(await listPending()).toEqual([]);
    expect(await listQuarantined()).toEqual([]);
    expect(draftKeys()).toEqual([]);
    expect(currentUser()).toBeNull();
    expect(hasAccessToken()).toBe(false);
    expect(supabaseAccessToken()).toBeNull();
    expect(localStorage.getItem('yawmi-sb-auth-token')).toBeNull();
    expect(localStorage.getItem('yawmi-sb-code-verifier')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('kept');
  });

  it('the person database itself is deleted, not only emptied', async () => {
    setCurrentUser(USER_A);
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    await wipeAfterDeletion();
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain(`yawmi-user-${USER_A}`);
  });
});
