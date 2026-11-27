// @vitest-environment happy-dom
// Sign-in with an account (issue #66): Supabase proves who the person is, POST /v1/auth/session
// turns that into the same Yawmi session pairing makes (in-memory token, HttpOnly cookie, device id
// and name in kv), and the Supabase session leaves the browser's storage at once.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authedFetch, clearAccessToken } from '../src/api/auth';
import { kvGet, kvSet } from '../src/data/cache';
import { isPaired, logout, pairDevice } from '../src/data/session';
import { closeDb, enqueue, pending } from '../src/sync/outbox';
import { currentUser, loadScope, setCurrentUser } from '../src/sync/scope';
import { tokenFor, USER_A, USER_B } from './helpers/tokens';

// The Supabase client, as far as this app uses it. It writes its session into the storage it was
// given, as the real one does, so the test can see that nothing of it is left behind.
const supabase = vi.hoisted(() => ({
  options: null as null | { storage: Storage; storageKey: string; flowType: string; url: string; headers: Record<string, string> },
  otp: vi.fn(),
  oauth: vi.fn(),
  exchange: vi.fn(),
  verify: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('@supabase/auth-js', () => ({
  GoTrueClient: class {
    constructor(options: NonNullable<typeof supabase.options>) {
      supabase.options = options;
    }
    signInWithOtp(credentials: unknown) {
      supabase.options?.storage.setItem(`${supabase.options.storageKey}-code-verifier`, '"verifier"');
      return supabase.otp(credentials);
    }
    signInWithOAuth(credentials: unknown) {
      return supabase.oauth(credentials);
    }
    async exchangeCodeForSession(code: string) {
      const result = await supabase.exchange(code);
      if (result?.data?.session) {
        supabase.options?.storage.setItem(supabase.options.storageKey, JSON.stringify(result.data.session));
        supabase.options?.storage.removeItem(`${supabase.options.storageKey}-code-verifier`);
      }
      return result;
    }
    verifyOtp(params: unknown) {
      return supabase.verify(params);
    }
    async signOut(options: unknown) {
      supabase.options?.storage.removeItem(supabase.options.storageKey);
      return supabase.signOut(options);
    }
  },
}));

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const SB_SESSION = { access_token: 'sb-access', refresh_token: 'sb-refresh-secret', expires_in: 3600 };

let fetchMock: ReturnType<typeof vi.fn>;
/** What the API answers; a test changes an entry to make a case. */
let routes: Record<string, () => Response | Promise<Response>>;

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  localStorage.clear();
  loadScope();
  clearAccessToken();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.example');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('VITE_AUTH_PROVIDERS', '');
  window.innerWidth = 1280;
  history.replaceState(null, '', '/login/callback?code=the-code');
  // The client is made once per page load (as in the app), so its options stay from the first test;
  // the calls are counted per test.
  vi.clearAllMocks();
  supabase.otp.mockResolvedValue({ data: {}, error: null });
  supabase.oauth.mockResolvedValue({ data: { url: 'https://project.supabase.example/auth/v1/authorize' }, error: null });
  supabase.exchange.mockResolvedValue({ data: { session: SB_SESSION }, error: null });
  supabase.signOut.mockResolvedValue({ error: null });
  routes = {
    '/v1/auth/session': () => json({ access_token: tokenFor(USER_A), device_id: 'dev-web-1', refresh_token: null }),
    '/v1/me': () => json({ id: USER_A, email: 'a@example.com', is_owner: false }),
    '/v1/auth/logout': () => new Response(null, { status: 204 }),
    '/v1/events': () => json({ accepted: 1, duplicates: 0 }),
  };
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const route = routes[String(input)];
    if (!route) throw new TypeError(`unexpected request ${String(input)}`);
    return route();
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  closeDb();
  clearAccessToken();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
  loadScope();
});

const call = (url: string): [string, RequestInit] | undefined =>
  fetchMock.mock.calls.find(([input]) => String(input) === url) as [string, RequestInit] | undefined;

describe('the email flow', () => {
  it('asks Supabase for a link that comes back to /login/callback, remembering where the person was going', async () => {
    const { signInWithEmail } = await import('../src/auth/client');
    await signInWithEmail('a@example.com', '/goals?view=table');
    expect(supabase.options).toMatchObject({ flowType: 'pkce', storageKey: 'yawmi-sb' });
    expect(supabase.options?.url).toBe('https://project.supabase.example/auth/v1');
    expect(supabase.options?.headers.apikey).toBe('sb_publishable_test');
    expect(supabase.otp).toHaveBeenCalledWith({
      email: 'a@example.com',
      options: { emailRedirectTo: `${location.origin}/login/callback`, shouldCreateUser: true },
    });
    expect(localStorage.getItem('yawmi.login.next')).toBe('/goals?view=table');
  });

  it('ends in the same stored session shape as pairing', async () => {
    const { completeSignIn } = await import('../src/auth/client');
    await completeSignIn();

    const exchange = call('/v1/auth/session');
    expect(exchange?.[1].method).toBe('POST');
    expect(exchange?.[1].credentials).toBe('include');
    expect(new Headers(exchange?.[1].headers).get('Authorization')).toBe('Bearer sb-access');
    expect(JSON.parse(String(exchange?.[1].body))).toEqual({ device_name: 'متصفح الحاسوب', kind: 'web' });

    expect(currentUser()).toBe(USER_A);
    const signedIn = { id: await kvGet('device_id'), name: await kvGet('device_name'), paired: await isPaired() };
    expect(signedIn).toEqual({ id: 'dev-web-1', name: 'متصفح الحاسوب', paired: true });

    // The bearer of every later request is the Yawmi token, as after pairing.
    routes['/v1/today'] = () => json({});
    await authedFetch('/v1/today');
    expect(new Headers(call('/v1/today')?.[1].headers).get('Authorization')).toBe(`Bearer ${tokenFor(USER_A)}`);

    // Pairing stores the very same keys.
    closeDb();
    Object.assign(globalThis, { indexedDB: new IDBFactory() });
    localStorage.clear();
    loadScope();
    routes['/v1/devices/pair'] = () => json({ access_token: tokenFor(USER_A), device_id: 'dev-web-1', refresh_token: null });
    await pairDevice('GOODCODE');
    const paired = { id: await kvGet('device_id'), name: await kvGet('device_name'), paired: await isPaired() };
    expect(paired).toEqual(signedIn);
    expect(currentUser()).toBe(USER_A);
  });

  it('removes the Supabase session from storage after the exchange', async () => {
    const { completeSignIn } = await import('../src/auth/client');
    localStorage.setItem('yawmi-sb-code-verifier', '"verifier"');
    await completeSignIn();
    expect(supabase.signOut).toHaveBeenCalledWith({ scope: 'local' });
    const left = Object.keys(localStorage).filter((key) => key.startsWith('yawmi-sb'));
    expect(left).toEqual([]);
    expect(Object.values(localStorage).join(' ')).not.toContain('sb-refresh-secret');
    expect(Object.values(localStorage).join(' ')).not.toContain('sb-access');
  });

  it('removes it even when the exchange is refused', async () => {
    const { completeSignIn } = await import('../src/auth/client');
    routes['/v1/auth/session'] = () => json({ detail: 'غير مصرّح' }, 401);
    await expect(completeSignIn()).rejects.toThrow();
    expect(Object.keys(localStorage).filter((key) => key.startsWith('yawmi-sb'))).toEqual([]);
    expect(currentUser()).toBeNull();
  });

  it('returns to the page the person wanted', async () => {
    localStorage.setItem('yawmi.login.next', '/habits/english?tab=days');
    const { completeSignIn } = await import('../src/auth/client');
    expect(await completeSignIn()).toBe('/habits/english?tab=days');
    expect(localStorage.getItem('yawmi.login.next')).toBeNull();
  });

  it.each(['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', '/login', '/login/callback?code=x'])(
    'never redirects to %s (only same-origin relative paths)',
    async (next) => {
      localStorage.setItem('yawmi.login.next', next);
      const { completeSignIn } = await import('../src/auth/client');
      expect(await completeSignIn()).toBe('/');
    },
  );

  it('accepts the token_hash link of an email template too', async () => {
    history.replaceState(null, '', '/login/callback?token_hash=th&type=magiclink');
    supabase.verify.mockResolvedValue({ data: { session: SB_SESSION }, error: null });
    const { completeSignIn } = await import('../src/auth/client');
    await completeSignIn();
    expect(supabase.verify).toHaveBeenCalledWith({ token_hash: 'th', type: 'magiclink' });
    expect(currentUser()).toBe(USER_A);
  });

  it('says so in Arabic when the link is expired or already used', async () => {
    history.replaceState(null, '', '/login/callback?error=access_denied&error_code=otp_expired');
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ message: 'رابط الدخول منتهٍ أو استُخدم من قبل.' });
    expect(call('/v1/auth/session')).toBeUndefined();
  });
});

describe('the providers', () => {
  it('signs in with a provider through a PKCE redirect back to the callback', async () => {
    const { signInWithProvider } = await import('../src/auth/client');
    await signInWithProvider('azure', '/review');
    expect(supabase.options?.flowType).toBe('pkce');
    expect(supabase.oauth).toHaveBeenCalledWith({
      provider: 'azure',
      options: { redirectTo: `${location.origin}/login/callback`, scopes: 'email' },
    });
    expect(localStorage.getItem('yawmi.login.next')).toBe('/review');
  });
});

describe('what a refused exchange says', () => {
  it.each([
    [401, {}, 'تعذّر التحقق من الدخول، أو انتهت صلاحيته. الدخول من جديد يحلّ ذلك.'],
    [409, { 'X-Yawmi-Error': 'device_limit' }, 'بلغ هذا الحساب حدّ الأجهزة المقترنة. إلغاء جهاز قديم من الإعدادات يفسح مكاناً لهذا.'],
    [409, { 'X-Yawmi-Error': 'account_changed' }, 'تغيّر الحساب أثناء الطلب. إعادة المحاولة متاحة.'],
    [429, {}, 'محاولات كثيرة في وقت قصير. المحاولة ممكنة بعد قليل.'],
    [500, {}, 'تعذّر الدخول الآن. إعادة المحاولة متاحة.'],
  ])('HTTP %i %j', async (status, headers, message) => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, status, headers);
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ message });
    expect(await isPaired()).toBe(false);
  });

  it('can try the exchange again with the token still in memory', async () => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 429);
    const { completeSignIn, retrySignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ retryable: true });
    routes['/v1/auth/session'] = () => json({ access_token: tokenFor(USER_A), device_id: 'dev-web-1', refresh_token: null });
    await retrySignIn();
    expect(await isPaired()).toBe(true);
  });

  it('says the connection failed when there is none', async () => {
    routes['/v1/auth/session'] = () => {
      throw new TypeError('Failed to fetch');
    };
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ message: 'تعذّر الاتصال', retryable: true });
  });
});

describe('without configuration', () => {
  it('reports the missing variables and loads nothing', async () => {
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '');
    const { authConfig } = await import('../src/auth/config');
    expect(authConfig()).toBeNull();
    const { signInWithEmail } = await import('../src/auth/client');
    await expect(signInWithEmail('a@example.com')).rejects.toMatchObject({ name: 'AuthNotConfigured' });
    expect(supabase.otp).not.toHaveBeenCalled();
  });

  it('lists only the known providers of VITE_AUTH_PROVIDERS, in a fixed order', async () => {
    vi.stubEnv('VITE_AUTH_PROVIDERS', ' azure, github,google ,apple,google');
    const { enabledProviders } = await import('../src/auth/config');
    expect(enabledProviders()).toEqual(['google', 'apple', 'azure']);
    vi.stubEnv('VITE_AUTH_PROVIDERS', '');
    expect(enabledProviders()).toEqual([]);
  });
});

describe('sign out', () => {
  it('sign out clears the session but keeps the unsent events of that user', async () => {
    const { completeSignIn, signOut } = await import('../src/auth/client');
    await completeSignIn();
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    routes['/v1/events'] = () => {
      throw new TypeError('Failed to fetch');
    };
    localStorage.setItem('yawmi-sb-left-over', 'x');

    await signOut({ confirmUnsent: async () => true });

    expect(call('/v1/auth/logout')).toBeDefined();
    expect(currentUser()).toBeNull();
    expect(location.pathname).toBe('/login');
    expect(await isPaired()).toBe(false);
    expect(Object.keys(localStorage).filter((key) => key.startsWith('yawmi-sb'))).toEqual([]);

    // B signs in on this browser: none of A's events, and none sent as B.
    setCurrentUser(USER_B);
    expect(await pending()).toBe(0);
    // A signs in again: the event is still there.
    setCurrentUser(USER_A);
    expect(await pending()).toBe(1);
  });

  it('keeps the device record of the person when the server refuses the sign-out', async () => {
    setCurrentUser(USER_A);
    await kvSet('device_id', 'dev-a');
    routes['/v1/auth/logout'] = () => new Response('x', { status: 500 });
    const { signOut } = await import('../src/auth/client');
    await expect(signOut()).rejects.toMatchObject({ name: 'LogoutError' });
    expect(currentUser()).toBe(USER_A);
    expect(await kvGet('device_id')).toBe('dev-a');
  });

  it('a plain logout (the device card) keeps them too', async () => {
    setCurrentUser(USER_A);
    await kvSet('device_id', 'dev-a');
    await enqueue('habit_logged', { habit_code: 'a1', status: 'done' });
    routes['/v1/events'] = () => {
      throw new TypeError('Failed to fetch');
    };
    await logout({ confirmUnsent: async () => true });
    setCurrentUser(USER_A);
    expect(await pending()).toBe(1);
  });
});
