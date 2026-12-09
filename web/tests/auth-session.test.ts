// @vitest-environment happy-dom
// Sign-in with an account (issue #66): Supabase proves who the person is, POST /v1/auth/session
// turns that into the same Yawmi session pairing makes (in-memory token, HttpOnly cookie, device id
// and name in kv), and the Supabase session leaves the browser's storage at once.
import 'fake-indexeddb/auto';

import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authedFetch, clearAccessToken, setAccessToken } from '../src/api/auth';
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

const SB_SESSION = { access_token: 'sb-access', refresh_token: 'sb-refresh-secret', expires_in: 3600, user: { email: 'a@example.com' } };

/** What pressing the button leaves in this browser: the pending start and the PKCE verifier. */
function startedHere(): void {
  localStorage.setItem('yawmi.login.pending', String(Date.now()));
  localStorage.setItem('yawmi-sb-code-verifier', '"verifier"');
}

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
  startedHere();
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
      // sign-up is closed by default (W18 fix round 1): a link is sent to an existing identity only
      options: { emailRedirectTo: `${location.origin}/login/callback`, shouldCreateUser: false },
    });
    expect(localStorage.getItem('yawmi.login.next')).toBe('/goals?view=table');
    expect(Number(localStorage.getItem('yawmi.login.pending'))).toBeGreaterThan(0);
  });

  it.each([
    ['', false],
    ['false', false],
    ['TRUE', false],
    ['1', false],
    ['true', true],
  ])('shouldCreateUser follows the build constant VITE_SIGNUP_OPEN=%j: %s', async (value, expected) => {
    vi.stubEnv('VITE_SIGNUP_OPEN', value);
    const { signInWithEmail } = await import('../src/auth/client');
    await signInWithEmail('a@example.com');
    expect(supabase.otp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ shouldCreateUser: expected }) }));
  });

  // W18 fix round 3 (SHOULD 1): with sign-up closed, Supabase refuses a link for an address with
  // no identity (422, `otp_disabled`; `signup_disabled` or "Signups not allowed for otp" on other
  // versions). The answer is the neutral one, the same words as a sent link, and not retryable.
  it.each([
    { status: 422, code: 'otp_disabled', message: 'Signups not allowed for otp' },
    { status: 422, code: 'signup_disabled', message: 'Signups not allowed for this instance' },
    { status: 422, message: 'Signups not allowed for otp' },
  ])('a refused link for an unknown address gives the neutral answer: %j', async (error) => {
    supabase.otp.mockResolvedValueOnce({ data: {}, error });
    const { AuthFlowError, SENT_IF_ACCOUNT, signInWithEmail } = await import('../src/auth/client');
    const refused = await signInWithEmail('nobody@example.com').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AuthFlowError);
    expect((refused as InstanceType<typeof AuthFlowError>).message).toBe(SENT_IF_ACCOUNT);
    expect(SENT_IF_ACCOUNT).toBe('إن كان للعنوان حساب فقد أُرسل رابط الدخول');
    expect((refused as InstanceType<typeof AuthFlowError>).retryable).toBe(false);
  });

  // W18 fix round 4: Supabase checks the resend gap and the hourly email cap only for an identity
  // it found (an unknown address is refused before, with the 422 above), so this 429 says the
  // address has an account. It gets the same neutral answer, not retryable.
  it.each([
    { status: 429, code: 'over_email_send_rate_limit', message: 'For security purposes, you can only request this after 42 seconds.' },
    { status: 429, code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' },
  ])('a refused resend for a known address gives the same neutral answer: %j', async (error) => {
    supabase.otp.mockResolvedValueOnce({ data: {}, error });
    const { AuthFlowError, SENT_IF_ACCOUNT, signInWithEmail } = await import('../src/auth/client');
    const refused = await signInWithEmail('a@example.com').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AuthFlowError);
    expect((refused as InstanceType<typeof AuthFlowError>).message).toBe(SENT_IF_ACCOUNT);
    expect((refused as InstanceType<typeof AuthFlowError>).retryable).toBe(false);
  });

  it('another 429 keeps the general wait-and-retry answer', async () => {
    supabase.otp.mockResolvedValueOnce({ data: {}, error: { status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' } });
    const { AuthFlowError, SENT_IF_ACCOUNT, signInWithEmail } = await import('../src/auth/client');
    const refused = await signInWithEmail('a@example.com').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AuthFlowError);
    expect((refused as InstanceType<typeof AuthFlowError>).message).not.toBe(SENT_IF_ACCOUNT);
    expect((refused as InstanceType<typeof AuthFlowError>).status).toBe(429);
    expect((refused as InstanceType<typeof AuthFlowError>).retryable).toBe(true);
  });

  it('otp_disabled with any other message (email sign-in off for the project) says the send failed', async () => {
    supabase.otp.mockResolvedValueOnce({ data: {}, error: { status: 422, code: 'otp_disabled', message: 'OTP is disabled' } });
    const { AuthFlowError, SENT_IF_ACCOUNT, signInWithEmail } = await import('../src/auth/client');
    const refused = await signInWithEmail('a@example.com').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AuthFlowError);
    expect((refused as InstanceType<typeof AuthFlowError>).message).not.toBe(SENT_IF_ACCOUNT);
    expect((refused as InstanceType<typeof AuthFlowError>).message).toContain('تعذّر إرسال رابط الدخول');
  });

  it('another 422 still says the send failed and can be retried', async () => {
    supabase.otp.mockResolvedValueOnce({ data: {}, error: { status: 422, code: 'validation_failed', message: 'Unable to validate email address' } });
    const { AuthFlowError, SENT_IF_ACCOUNT, signInWithEmail } = await import('../src/auth/client');
    const refused = await signInWithEmail('a@example.com').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(AuthFlowError);
    expect((refused as InstanceType<typeof AuthFlowError>).message).not.toBe(SENT_IF_ACCOUNT);
    expect((refused as InstanceType<typeof AuthFlowError>).message).toContain('تعذّر إرسال رابط الدخول');
    expect((refused as InstanceType<typeof AuthFlowError>).retryable).toBe(true);
  });

  it('after a sign-in, the Supabase token and address are no longer held in this tab (SEC-5 round 4)', async () => {
    const { AuthFlowError, completeSignIn, retrySignIn, supabaseAccessToken } = await import('../src/auth/client');
    expect(await completeSignIn()).toEqual({ kind: 'done', next: '/' });

    expect(supabaseAccessToken()).toBeNull();
    await expect(retrySignIn()).rejects.toBeInstanceOf(AuthFlowError);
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
    routes['/v1/auth/pair'] = () => json({ access_token: tokenFor(USER_A), device_id: 'dev-web-1', refresh_token: null });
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
    expect(await completeSignIn()).toEqual({ kind: 'done', next: '/habits/english?tab=days' });
    expect(localStorage.getItem('yawmi.login.next')).toBeNull();
  });

  it.each(['https://evil.example/x', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', '/login', '/login/callback?code=x'])(
    'never redirects to %s (only same-origin relative paths)',
    async (next) => {
      localStorage.setItem('yawmi.login.next', next);
      const { completeSignIn } = await import('../src/auth/client');
      expect(await completeSignIn()).toEqual({ kind: 'done', next: '/' });
    },
  );

  // Security review of PR 75, M1 (specification change): this test used to accept a token_hash
  // link, which anyone can make for their own account and send to someone else (login CSRF). A
  // callback is completed only for a PKCE code of a sign-in this browser started.
  const NOT_HERE = 'يُفتح رابط البريد في المتصفح نفسه الذي طُلب منه الدخول، لا من داخل تطبيق البريد. ويمكن طلب رابط جديد من صفحة الدخول.';
  const fragmentTokens = ['access', 'refresh'].map((kind) => `${kind}_token=x`).join('&');

  it.each([
    ['a token_hash link', '/login/callback?token_hash=th&type=magiclink'],
    ['a token_hash beside a code', '/login/callback?code=c&token_hash=th&type=magiclink'],
    ['tokens in the fragment (implicit flow)', `/login/callback#${fragmentTokens}&type=magiclink`],
  ])('refuses %s, asking Supabase nothing and signing nobody in', async (_name, href) => {
    history.replaceState(null, '', href);
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ message: NOT_HERE });
    expect(supabase.verify).not.toHaveBeenCalled();
    expect(supabase.exchange).not.toHaveBeenCalled();
    expect(call('/v1/auth/session')).toBeUndefined();
    expect(currentUser()).toBeNull();
  });

  it.each([
    ['no pending start', () => localStorage.removeItem('yawmi.login.pending')],
    ['no PKCE verifier', () => localStorage.removeItem('yawmi-sb-code-verifier')],
    ['a pending start older than an hour', () => localStorage.setItem('yawmi.login.pending', String(Date.now() - 2 * 3_600_000))],
  ])('refuses a code with %s: the link was not started in this browser', async (_name, undo) => {
    undo();
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ message: NOT_HERE });
    expect(supabase.exchange).not.toHaveBeenCalled();
    expect(call('/v1/auth/session')).toBeUndefined();
  });

  it('uses a pending start once: the same link a second time is refused', async () => {
    const { completeSignIn } = await import('../src/auth/client');
    await completeSignIn();
    localStorage.setItem('yawmi-sb-code-verifier', '"verifier"');
    await expect(completeSignIn()).rejects.toMatchObject({ message: NOT_HERE });
  });

  it('says so in Arabic when the link is expired or already used', async () => {
    history.replaceState(null, '', '/login/callback?error=access_denied&error_code=otp_expired');
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ message: 'رابط الدخول منتهٍ أو استُخدم من قبل.' });
    expect(call('/v1/auth/session')).toBeUndefined();
  });
});

describe('signing in over a live session of someone else (security review of PR 75, M1 and M2)', () => {
  beforeEach(async () => {
    // A is signed in on this browser, with a journal draft and a push subscription.
    setCurrentUser(USER_A);
    setAccessToken(tokenFor(USER_A));
    await kvSet('device_id', 'dev-a');
    const { writeDraft } = await import('../src/pages/day/draft');
    writeDraft('2026-11-27', 'evening', { note: 'نص خاص بالأول' });
    routes['/v1/me'] = () => json({ id: USER_A, email: 'a@example.com', is_owner: false });
    supabase.exchange.mockResolvedValue({ data: { session: { ...SB_SESSION, user: { email: 'b@example.com' } } }, error: null });
  });

  it('stops and asks, showing both addresses, without changing anything', async () => {
    const { completeSignIn } = await import('../src/auth/client');
    expect(await completeSignIn()).toEqual({ kind: 'confirm', currentEmail: 'a@example.com', incomingEmail: 'b@example.com' });
    expect(call('/v1/auth/session')).toBeUndefined();
    expect(call('/v1/auth/logout')).toBeUndefined();
    expect(currentUser()).toBe(USER_A);
    expect(Object.keys(localStorage).filter((key) => key.startsWith('yawmi-sb'))).toEqual([]);
  });

  it('on confirm, ends A first (logout, push dropped, draft gone), then signs in B, who never sees A', async () => {
    const unsubscribe = vi.fn(async () => true);
    const subscription = { unsubscribe, endpoint: 'https://push.example/a' };
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } }) },
    });
    const { completeSignIn, confirmSwitch } = await import('../src/auth/client');
    await completeSignIn();
    let loggedOutAs: string | null = null;
    routes['/v1/auth/logout'] = () => {
      loggedOutAs = currentUser();
      return new Response(null, { status: 204 });
    };
    routes['/v1/auth/session'] = () => json({ access_token: tokenFor(USER_B), device_id: 'dev-b', refresh_token: null });
    routes['/v1/me'] = () => json({ id: USER_B, email: 'b@example.com', is_owner: false });

    expect(await confirmSwitch()).toBe('/');
    const order = fetchMock.mock.calls.map(([input]) => String(input)).filter((url) => url.startsWith('/v1/auth/'));
    expect(order.slice(-2)).toEqual(['/v1/auth/logout', '/v1/auth/session']);
    expect(loggedOutAs).toBe(USER_A); // A's device, with A's cookie, before B exists here
    // The exchange carries the browser's cookie, so the server sees the old device as well and
    // revokes it in the same transaction that issues B's session (the server-side contract).
    expect(call('/v1/auth/session')?.[1].credentials).toBe('include');
    expect(unsubscribe).toHaveBeenCalledTimes(1); // the endpoint is no longer bound to anyone
    expect(currentUser()).toBe(USER_B);
    expect(await kvGet('device_id')).toBe('dev-b');

    const { readDraft, writeDraft } = await import('../src/pages/day/draft');
    expect(readDraft('2026-11-27', 'evening')).toBeUndefined();
    writeDraft('2026-11-27', 'evening', { note: 'نص الثاني' });
    expect(Object.values(localStorage).join(' ')).not.toContain('نص خاص بالأول');
  });

  it("after the switch, the new person's Supabase token and address are no longer held in this tab (SEC-5 round 4)", async () => {
    const { AuthFlowError, completeSignIn, confirmSwitch, retrySignIn, supabaseAccessToken } = await import('../src/auth/client');
    await completeSignIn();
    routes['/v1/auth/session'] = () => json({ access_token: tokenFor(USER_B), device_id: 'dev-b', refresh_token: null });
    routes['/v1/me'] = () => json({ id: USER_B, email: 'b@example.com', is_owner: false });
    expect(supabaseAccessToken()).not.toBeNull(); // while the question waits, a retry may still need it

    await confirmSwitch();

    expect(currentUser()).toBe(USER_B);
    expect(supabaseAccessToken()).toBeNull();
    await expect(retrySignIn()).rejects.toBeInstanceOf(AuthFlowError); // nothing left to retry with
  });

  it("another tab's sign-out drops a question that waits: the token and the address of the new sign-in are forgotten (SEC-5 round 5)", async () => {
    const { AuthFlowError, completeSignIn, confirmSwitch, supabaseAccessToken } = await import('../src/auth/client');
    const { watchOtherTabs } = await import('../src/sync/scope');
    const stop = watchOtherTabs();
    expect(await completeSignIn()).toMatchObject({ kind: 'confirm' });
    expect(supabaseAccessToken()).not.toBeNull();

    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: null }));
    stop();

    expect(supabaseAccessToken()).toBeNull();
    await expect(confirmSwitch()).rejects.toBeInstanceOf(AuthFlowError); // the question is void: nobody to switch from
    expect(call('/v1/auth/session')).toBeUndefined();
  });

  it("another tab's switch to another person keeps the question that waits: only a sign-out forgets the token (SEC-5 round 6)", async () => {
    const { completeSignIn, supabaseAccessToken } = await import('../src/auth/client');
    const { watchOtherTabs } = await import('../src/sync/scope');
    const stop = watchOtherTabs();
    expect(await completeSignIn()).toMatchObject({ kind: 'confirm' });
    expect(supabaseAccessToken()).not.toBeNull();

    // Another tab paired B: this tab follows by a reload, and the end of A's session inside it keeps the token.
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: USER_B }));
    stop();

    expect(supabaseAccessToken()).not.toBeNull();
  });

  it("another tab's sign-out after a retryable failure drops the token: the next person's retry exchanges nothing (SEC-5 round 5)", async () => {
    // A is signed in here; the callback tab holds A's own Supabase token because the exchange failed for a passing reason.
    supabase.exchange.mockResolvedValue({ data: { session: SB_SESSION }, error: null });
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 429);
    const { AuthFlowError, completeSignIn, retrySignIn, supabaseAccessToken } = await import('../src/auth/client');
    const { watchOtherTabs } = await import('../src/sync/scope');
    const stop = watchOtherTabs();
    await expect(completeSignIn()).rejects.toMatchObject({ retryable: true });
    expect(supabaseAccessToken()).not.toBeNull();
    const exchanges = (): number => fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/auth/session').length;
    expect(exchanges()).toBe(1);

    // A signs out in another tab on this shared browser; the next person lands on the same callback page and retries.
    window.dispatchEvent(new StorageEvent('storage', { key: 'yawmi.user', oldValue: USER_A, newValue: null }));
    stop();
    routes['/v1/auth/session'] = () => json({ access_token: tokenFor(USER_B), device_id: 'dev-b', refresh_token: null });

    expect(supabaseAccessToken()).toBeNull();
    await expect(retrySignIn()).rejects.toBeInstanceOf(AuthFlowError);
    expect(exchanges()).toBe(1); // A's token was not exchanged again, for anyone
  });

  describe("a change of person that no event announced (SEC-5 round 7, leader check 8)", () => {
    const exchanges = (): number => fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/auth/session').length;
    const logouts = (): number => fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/auth/logout').length;

    it("a sign-out in another tab that this tab was never told of: confirmSwitch exchanges nothing", async () => {
      const { AuthFlowError, completeSignIn, confirmSwitch } = await import('../src/auth/client');
      expect(await completeSignIn()).toMatchObject({ kind: 'confirm' });
      localStorage.removeItem('yawmi.user'); // no storage event reaches this tab
      await expect(confirmSwitch()).rejects.toBeInstanceOf(AuthFlowError);
      expect(exchanges()).toBe(0);
      expect(logouts()).toBe(0);
    });

    it("a sign-out in another tab that this tab was never told of: retrySignIn exchanges nothing", async () => {
      routes['/v1/auth/session'] = () => json({ detail: 'x' }, 429);
      supabase.exchange.mockResolvedValue({ data: { session: SB_SESSION }, error: null });
      const { AuthFlowError, completeSignIn, retrySignIn } = await import('../src/auth/client');
      await expect(completeSignIn()).rejects.toMatchObject({ retryable: true });
      expect(exchanges()).toBe(1);
      localStorage.removeItem('yawmi.user');
      routes['/v1/auth/session'] = () => json({ access_token: tokenFor(USER_B), device_id: 'dev-b', refresh_token: null });
      await expect(retrySignIn()).rejects.toBeInstanceOf(AuthFlowError);
      expect(exchanges()).toBe(1);
    });

    it("another tab switched to another person, unannounced: the question about A is void and confirmSwitch exchanges nothing", async () => {
      const { AuthFlowError, completeSignIn, confirmSwitch } = await import('../src/auth/client');
      expect(await completeSignIn()).toMatchObject({ kind: 'confirm' });
      localStorage.setItem('yawmi.user', USER_B);
      await expect(confirmSwitch()).rejects.toBeInstanceOf(AuthFlowError);
      expect(exchanges()).toBe(0);
      expect(logouts()).toBe(0);
    });

    // SEC-7 R6 (a lock): a same-tab wipe ends the scope with `closeScope`, not through the event that forgets
    // the sign-in. «تأكيد» is still refused, because `current` is now null and `here.user` is A (round 7's check).
    it("a wipe of this tab's own session: the retry token survives, and confirmSwitch exchanges and logs out nothing", async () => {
      const { AuthFlowError, completeSignIn, confirmSwitch, supabaseAccessToken } = await import('../src/auth/client');
      const { installUnauthorizedWipe, wipeSettled } = await import('../src/data/session');
      expect(await completeSignIn()).toMatchObject({ kind: 'confirm' });
      routes['/v1/today'] = () => json({ detail: 'x' }, 401);
      routes['/v1/auth/refresh'] = () => json({ detail: 'x' }, 401);
      setAccessToken(tokenFor(USER_A));
      const stop = installUnauthorizedWipe();
      try {
        await authedFetch('/v1/today').catch(() => undefined);
        await wipeSettled();
      } finally {
        stop();
      }
      expect(currentUser()).toBeNull();
      expect(supabaseAccessToken()).not.toBeNull(); // a wipe is the server's refusal, not a person leaving

      await expect(confirmSwitch()).rejects.toBeInstanceOf(AuthFlowError);

      expect(supabaseAccessToken()).toBeNull();
      expect(exchanges()).toBe(0);
      expect(logouts()).toBe(0);
    });
  });

  it('on keep, nothing changes for A and the new sign-in is forgotten', async () => {
    const { cancelSwitch, completeSignIn, supabaseAccessToken } = await import('../src/auth/client');
    await completeSignIn();
    expect(cancelSwitch()).toBe('/');
    expect(supabaseAccessToken()).toBeNull();
    expect(currentUser()).toBe(USER_A);
    expect(call('/v1/auth/logout')).toBeUndefined();
    const { readDraft } = await import('../src/pages/day/draft');
    expect(readDraft('2026-11-27', 'evening')).toEqual({ note: 'نص خاص بالأول' });
  });

  it('does not switch when A cannot be signed out on the server', async () => {
    const { completeSignIn, confirmSwitch } = await import('../src/auth/client');
    await completeSignIn();
    routes['/v1/auth/logout'] = () => new Response('x', { status: 500 });
    await expect(confirmSwitch()).rejects.toMatchObject({ name: 'LogoutError' });
    expect(currentUser()).toBe(USER_A);
    expect(call('/v1/auth/session')).toBeUndefined();
  });

  it('the same address signs in again without a question', async () => {
    supabase.exchange.mockResolvedValue({ data: { session: SB_SESSION }, error: null });
    const { completeSignIn } = await import('../src/auth/client');
    expect((await completeSignIn()).kind).toBe('done');
  });
});

describe('journal drafts are per person', () => {
  it('B never reads the draft A left, and A finds it again', async () => {
    const { readDraft, writeDraft } = await import('../src/pages/day/draft');
    setCurrentUser(USER_A);
    writeDraft('2026-11-27', 'morning', { note: 'كلمات الأول' });
    setCurrentUser(USER_B);
    expect(readDraft('2026-11-27', 'morning')).toBeUndefined();
    setCurrentUser(USER_A);
    expect(readDraft('2026-11-27', 'morning')).toEqual({ note: 'كلمات الأول' });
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
    // W15: sign-up is closed by default; a deletion that is still being completed blocks the same identity
    [403, { 'X-Yawmi-Error': 'signup_closed' }, 'التسجيل بحسابات جديدة غير مفتوح الآن. الحسابات القائمة تدخل كما هي.'],
    [409, { 'X-Yawmi-Error': 'account_deleting' }, 'حذف هذا الحساب قيد الإكمال، ولا يمكن الدخول به الآن. يكتمل دون حاجة إلى أي إجراء آخر.'],
    [429, {}, 'محاولات كثيرة في وقت قصير. المحاولة ممكنة بعد قليل.'],
    [500, {}, 'تعذّر الدخول الآن. إعادة المحاولة متاحة.'],
  ])('HTTP %i %j', async (status, headers, message) => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, status, headers);
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ message });
    expect(await isPaired()).toBe(false);
  });

  it('a closed sign-up is not a retry: the same attempt gets the same answer', async () => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 403, { 'X-Yawmi-Error': 'signup_closed' });
    const { completeSignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ code: 'signup_closed', retryable: false });
  });

  it('can try the exchange again with the token still in memory', async () => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 429);
    const { completeSignIn, retrySignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ retryable: true });
    routes['/v1/auth/session'] = () => json({ access_token: tokenFor(USER_A), device_id: 'dev-web-1', refresh_token: null });
    await retrySignIn();
    expect(await isPaired()).toBe(true);
  });

  it('a retry asks the question too when someone else signed in meanwhile (re-review S-A)', async () => {
    routes['/v1/auth/session'] = () => json({ detail: 'x' }, 429);
    const { completeSignIn, retrySignIn } = await import('../src/auth/client');
    await expect(completeSignIn()).rejects.toMatchObject({ retryable: true });
    // Another tab signed in as someone else before the retry.
    setCurrentUser(USER_B);
    setAccessToken(tokenFor(USER_B));
    routes['/v1/me'] = () => json({ id: USER_B, email: 'b@example.com', is_owner: false });
    routes['/v1/auth/session'] = () => json({ access_token: tokenFor(USER_A), device_id: 'dev-web-1', refresh_token: null });
    expect(await retrySignIn()).toEqual({ kind: 'confirm', currentEmail: 'b@example.com', incomingEmail: 'a@example.com' });
    expect(call('/v1/auth/logout')).toBeUndefined();
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/v1/auth/session')).toHaveLength(1);
    expect(currentUser()).toBe(USER_B);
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
