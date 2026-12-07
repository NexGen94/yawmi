// @vitest-environment happy-dom
// The account requests (W15): the export download and the deletion, and what the browser forgets once
// the account is gone. fetch is stubbed; no module is mocked.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DeletionError, DeletionUnknown, downloadExport, ExportError, requestDeletion } from '../../src/account/api';
import { captureScope, wipeAfterDeletion } from '../../src/account/wipe';
import { hasAccessToken, refreshTimeouts, setAccessToken } from '../../src/api/auth';
import { forgetSupabaseToken, rememberSupabaseToken, supabaseAccessToken } from '../../src/auth/client';
import { readCache, scopeTicket, writeCache } from '../../src/data/cache';
import { DRAFT_PREFIX, draftKeys } from '../../src/data/drafts';
import { closeDb, enqueue, listPending, listQuarantined } from '../../src/sync/outbox';
import { currentUser, loadScope, setCurrentUser } from '../../src/sync/scope';
import { tokenFor, USER_A, USER_B } from '../helpers/tokens';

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

  // SEC-7: after a 401 the refresh may bring another person's token (they signed in in another tab):
  // the export is not replayed under it, so their data never lands on a screen of the first person.
  it('is not replayed under the token of another person who signed in meanwhile', async () => {
    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A));
    let calls = 0;
    routes['/v1/export'] = () => (++calls === 1 ? json({ detail: 'x' }, 401) : json({ format: 'yawmi-export' }));
    routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(USER_B) });
    const error = await downloadExport(captureScope()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ExportError);
    expect(error).toMatchObject({ message: 'تعذّر تصدير البيانات الآن. إعادة المحاولة متاحة.', offline: false });
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/export')).toHaveLength(1);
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

  it('a refusal before anything happened says that nothing was deleted', async () => {
    routes['/v1/account/delete'] = () => json({ detail: 'x' }, 403);
    const error = await requestDeletion().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeletionError);
    expect(error).not.toBeInstanceOf(DeletionUnknown);
    expect((error as DeletionError).message).toContain('لم يُحذف شيء');
  });

  // SEC-7 (D-120): the deletion is pinned to the person who confirmed it. After a 401 the refresh may
  // bring another person's token (the refresh cookie is shared by the tabs); the replay is then never
  // sent, so A's confirmation can never delete B's account.
  describe('when the refresh after a 401 brings a token', () => {
    const arrange = (refreshedFor: string): { deletes: () => Array<string | null> } => {
      setCurrentUser(USER_A);
      setAccessToken(tokenFor(USER_A));
      let calls = 0;
      routes['/v1/account/delete'] = () =>
        ++calls === 1 ? json({ detail: 'x' }, 401) : json({ status: 'pending_identity', message: 'تبقى خطوة أخيرة' }, 202);
      routes['/v1/auth/refresh'] = () => json({ access_token: tokenFor(refreshedFor) });
      return {
        deletes: () =>
          fetchMock.mock.calls
            .filter(([input]) => String(input) === '/v1/account/delete')
            .map(([, init]) => new Headers((init as RequestInit | undefined)?.headers).get('Authorization')),
      };
    };

    it('of another person, nothing is replayed and nothing was deleted', async () => {
      const { deletes } = arrange(USER_B);
      const error = await requestDeletion(captureScope()).catch((e: unknown) => e);
      expect(deletes()).toEqual([`Bearer ${tokenFor(USER_A)}`]);
      expect(error).toBeInstanceOf(DeletionError);
      expect(error).not.toBeInstanceOf(DeletionUnknown);
      expect((error as DeletionError).message).toContain('لم يُحذف شيء');
    });

    it('of the same person, the replay goes out and its answer is the outcome', async () => {
      const { deletes } = arrange(USER_A);
      expect(await requestDeletion(captureScope())).toEqual({ status: 'pending_identity', message: 'تبقى خطوة أخيرة' });
      expect(deletes()).toEqual([`Bearer ${tokenFor(USER_A)}`, `Bearer ${tokenFor(USER_A)}`]);
    });
  });

  // After the request has gone out the account may be deleted already (the server commits the
  // deletion before it answers): a lost reply, a 5xx or a 401 after the tombstone is NOT "nothing was
  // deleted", and the person is not told so.
  it.each([
    ['a network failure', () => fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')), 'network'],
    ['a 500 answer', () => (routes['/v1/account/delete'] = () => json({ detail: 'x' }, 500)), 'server'],
    ['a 503 answer', () => (routes['/v1/account/delete'] = () => json({ detail: 'x' }, 503)), 'server'],
    [
      'a 401 the session cannot recover from',
      () => {
        routes['/v1/account/delete'] = () => json({ detail: 'x' }, 401);
        routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
      },
      'session',
    ],
  ])('%s leaves the outcome unknown, and says it may have started', async (_name, arrange, reason) => {
    arrange();
    const error = await requestDeletion().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeletionUnknown);
    expect((error as DeletionUnknown).reason).toBe(reason);
    const message = (error as DeletionUnknown).message;
    expect(message).toContain('قد يكون بدأ');
    expect(message).not.toContain('لم يُحذف شيء');
    expect(message).toContain('إعادة المحاولة متاحة');
  });
});

// A RefreshError is a failure that does not condemn the session: a 503 or 429 on the refresh, a refresh
// that never answers, another tab holding the refresh lock. The delete request never went out (or came
// back refused), so it is NOT a dead session: the person is never led to read it as "the account is gone".
describe('a refresh that fails without condemning the session', () => {
  const saved = { ...refreshTimeouts };
  afterEach(() => Object.assign(refreshTimeouts, saved));
  // The access token has expired: the delete request is refused with a 401 (nothing ran), and the refresh
  // that should renew it fails without saying the session is dead.
  const refreshAnswers = (status: number): void => {
    routes['/v1/account/delete'] = () => json({ detail: 'x' }, 401);
    routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, status);
  };

  it.each([
    ['a refresh answered with 503', () => refreshAnswers(503)],
    ['a refresh answered with 429', () => refreshAnswers(429)],
    [
      'a refresh that never answers',
      () => {
        refreshTimeouts.requestMs = 30;
        fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input) !== '/v1/auth/refresh') return Promise.resolve(json({ detail: 'x' }, 401));
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error), { once: true });
          });
        });
      },
    ],
  ])('%s is not a session that ended: the outcome stays unknown and says so', async (_name, arrange) => {
    arrange();
    const error = await requestDeletion().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeletionUnknown);
    expect((error as DeletionUnknown).reason).toBe('refresh');
    expect((error as DeletionUnknown).reason).not.toBe('session');
    expect((error as DeletionUnknown).message).toContain('قد يكون بدأ');
    expect((error as DeletionUnknown).message).not.toContain('لم يُحذف شيء');
    expect((error as DeletionUnknown).message).toContain('إعادة المحاولة متاحة');
  });
});

describe('after the account is deleted', () => {
  it('this browser forgets the person: caches, drafts, queue, quarantine, scope, tokens', async () => {
    setCurrentUser(USER_A);
    await writeCache('settings', { x: 1 }, scopeTicket());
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

describe('what the wipe forgets when the scope changed after the request', () => {
  it('deletes the database of the person captured before the request, whoever is current now', async () => {
    setCurrentUser(USER_A);
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    const scope = captureScope();
    expect(scope.user).toBe(USER_A);
    // a late 401 elsewhere ended the scope before the wipe ran: nobody is current any more
    setCurrentUser(null);
    await wipeAfterDeletion(scope);
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain(`yawmi-user-${USER_A}`);
  });

  it('does not touch another person who signed in meanwhile', async () => {
    setCurrentUser(USER_A);
    await enqueue('app_opened', {}, new Date('2026-12-03T10:00:00Z'));
    const scope = captureScope();
    setCurrentUser(USER_B); // another tab signed in as someone else
    closeDb();
    await enqueue('app_opened', {}, new Date('2026-12-03T10:05:00Z'));
    localStorage.setItem('yawmi-sb-auth-token', '{"refresh":"theirs"}');
    localStorage.setItem(`${DRAFT_PREFIX}u.${USER_A}.day.2026-12-03`, 'mine');
    localStorage.setItem(`${DRAFT_PREFIX}u.${USER_B}.day.2026-12-03`, 'theirs');
    localStorage.setItem(`${DRAFT_PREFIX}day.2026-12-03`, 'from before accounts');

    await wipeAfterDeletion(scope);

    // the deleted person's drafts go; the other person's, and the unscoped ones, stay
    expect(draftKeys(`${DRAFT_PREFIX}u.${USER_A}.`)).toEqual([]);
    expect(localStorage.getItem(`${DRAFT_PREFIX}u.${USER_B}.day.2026-12-03`)).toBe('theirs');
    expect(localStorage.getItem(`${DRAFT_PREFIX}day.2026-12-03`)).toBe('from before accounts');

    expect(currentUser()).toBe(USER_B);
    expect(await listPending()).toHaveLength(1); // their queue is theirs
    expect(localStorage.getItem('yawmi-sb-auth-token')).toBe('{"refresh":"theirs"}');
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).not.toContain(`yawmi-user-${USER_A}`);
    expect(names).toContain(`yawmi-user-${USER_B}`);
  });
});
