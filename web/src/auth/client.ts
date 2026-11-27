// Sign-in with an account, through Supabase Auth. `@supabase/auth-js` is imported on demand only
// (a dynamic import, its own chunk): the first load never carries it (tests/chunks.test.ts).
//
// Supabase only proves who the person is. Its session is exchanged at once for a Yawmi session
// (POST /v1/auth/session, `exchangeSession`), and then dropped: revoked on Supabase's side and
// removed from storage, so no Supabase token stays in localStorage. From then on the Yawmi refresh
// cookie carries the session, exactly as after pairing. The Supabase access token alone is kept in
// this tab's memory until it expires, for the one call that needs it later (the owner claim).
//
// PKCE, for the email link too: the code verifier must survive the round trip through the email or
// the provider, possibly into another tab, so the client keeps it in localStorage under `yawmi-sb*`
// until the exchange, which removes every such key. A callback this browser did not start (no
// pending start, no verifier, a `token_hash`, tokens in the fragment) is refused: it could sign the
// person into someone else's account (security review of PR 75, M1).

import type { GoTrueClient, Session } from '@supabase/auth-js';

import { authedFetch, Unauthorized } from '../api/auth';
import { endSessionBeforeSwitch, isPaired, logout, type LogoutOptions } from '../data/session';
import { currentUser, isScoped } from '../sync/scope';
import { authConfig, type Provider } from './config';
import { AuthFlowError, exchangeSession, NO_CONNECTION, SESSION_MESSAGES } from './exchange';
import { CALLBACK_PATH, safeNext } from './paths';

export { AuthFlowError } from './exchange';

const STORAGE_PREFIX = 'yawmi-sb';
/** Where the person was going, kept across the round trip (a path of this site, never a URL). */
const NEXT_KEY = 'yawmi.login.next';
/** How long a revocation may take before the storage is cleared anyway. */
const DROP_TIMEOUT_MS = 5_000;

const LINK_EXPIRED = 'رابط الدخول منتهٍ أو استُخدم من قبل.';
const LINK_INCOMPLETE = 'رابط الدخول ناقص. الدخول من جديد يحلّ ذلك.';
const NOT_COMPLETED = 'لم يكتمل الدخول. المحاولة من جديد متاحة.';
const SEND_FAILED = 'تعذّر إرسال رابط الدخول. إعادة المحاولة متاحة.';
const START_FAILED = 'تعذّر بدء الدخول. إعادة المحاولة متاحة.';
const NEEDS_SIGN_IN = 'الدخول يحتاج بدءاً جديداً من صفحة الدخول.';
const NOT_STARTED_HERE = 'هذا الرابط لم يبدأ من هذا المتصفح، فلا يُكمَل به الدخول. الدخول يبدأ من صفحة الدخول.';

/** Sign-in with an account is not set up in this build (no URL or no publishable key). */
export class AuthNotConfigured extends Error {
  constructor() {
    super('sign-in with an account is not configured');
    this.name = 'AuthNotConfigured';
  }
}

/** localStorage that never throws (a private window, blocked site data). */
const storage: { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } = {
  getItem(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // the round trip will then fail with a clear message on the callback
    }
  },
  removeItem(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      // nothing to remove
    }
  },
};

let clientPromise: Promise<GoTrueClient> | null = null;

function client(): Promise<GoTrueClient> {
  const config = authConfig();
  if (config === null) return Promise.reject(new AuthNotConfigured());
  clientPromise ??= import('@supabase/auth-js')
    .then(
      ({ GoTrueClient: Client }) =>
        new Client({
          url: config.authUrl,
          headers: { apikey: config.publishableKey },
          storageKey: STORAGE_PREFIX,
          storage,
          flowType: 'pkce',
          persistSession: true,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        }),
    )
    .catch((error: unknown) => {
      clientPromise = null;
      throw error;
    });
  return clientPromise;
}

function callbackUrl(): string {
  return `${location.origin}${CALLBACK_PATH}`;
}

function rememberNext(next: string | undefined): void {
  const path = safeNext(next);
  if (path === '/') storage.removeItem(NEXT_KEY);
  else storage.setItem(NEXT_KEY, path);
}

function takeNext(): string {
  const path = safeNext(storage.getItem(NEXT_KEY));
  storage.removeItem(NEXT_KEY);
  return path;
}

/** Every key of the Supabase client: its session, its code verifier, its user. */
function purgeSupabaseStorage(): void {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key !== null && key.startsWith(STORAGE_PREFIX)) keys.push(key);
    }
  } catch {
    return;
  }
  for (const key of keys) storage.removeItem(key);
}

let memory: { token: string; expiresAt: number } | null = null;

/** Keep the Supabase access token in this tab's memory until `expiresAt` (ms). */
export function rememberSupabaseToken(token: string, expiresAt: number): void {
  memory = { token, expiresAt };
}

export function forgetSupabaseToken(): void {
  memory = null;
}

/** The Supabase access token of a sign-in made in this tab, while it is valid for another minute. */
export function supabaseAccessToken(): string | null {
  if (memory === null || memory.expiresAt - 60_000 <= Date.now()) return null;
  return memory.token;
}

function serviceError(error: { status?: number } | null | undefined, fallback: string): AuthFlowError {
  if (error?.status === 429) return new AuthFlowError(SESSION_MESSAGES.too_many, { status: 429, retryable: true });
  if (error?.status === undefined || error.status === 0) return new AuthFlowError(NO_CONNECTION, { retryable: true });
  return new AuthFlowError(fallback, { status: error.status, retryable: true });
}


/**
 * The sign-in this browser started (security review of PR 75, M1): written when the person presses
 * the button, read and removed by the callback. With the PKCE verifier the Supabase client keeps
 * beside it, it is what makes a callback ours: a link made elsewhere, or opened in another
 * browser, finds neither and is refused before anything is exchanged.
 */
const PENDING_KEY = 'yawmi.login.pending';
/** A sign-in link lives an hour at most (Supabase's default); a pending start older than that is stale. */
const PENDING_MAX_AGE_MS = 60 * 60 * 1000;

function markPending(): void {
  storage.setItem(PENDING_KEY, String(Date.now()));
}

function takePending(): boolean {
  const raw = storage.getItem(PENDING_KEY);
  storage.removeItem(PENDING_KEY);
  const at = Number(raw);
  return raw !== null && Number.isFinite(at) && Date.now() - at >= 0 && Date.now() - at <= PENDING_MAX_AGE_MS;
}

/** Send a one-time sign-in link to `email` (the PKCE email flow: the link comes back with a
 *  `code` this browser alone can exchange). It opens /login/callback, which then goes to `next`. */
export async function signInWithEmail(email: string, next?: string): Promise<void> {
  const auth = await client();
  rememberNext(next);
  markPending();
  let result: Awaited<ReturnType<GoTrueClient['signInWithOtp']>>;
  try {
    result = await auth.signInWithOtp({ email, options: { emailRedirectTo: callbackUrl(), shouldCreateUser: true } });
  } catch (cause) {
    throw new AuthFlowError(NO_CONNECTION, { retryable: true, cause });
  }
  if (result.error) throw serviceError(result.error, SEND_FAILED);
}

/** Leave for the provider's sign-in (a PKCE redirect); it comes back to /login/callback. */
export async function signInWithProvider(provider: Provider, next?: string): Promise<void> {
  const auth = await client();
  rememberNext(next);
  markPending();
  let result: Awaited<ReturnType<GoTrueClient['signInWithOAuth']>>;
  try {
    // Microsoft gives the address only when asked for it (Supabase's Azure guide).
    const options = provider === 'azure' ? { redirectTo: callbackUrl(), scopes: 'email' } : { redirectTo: callbackUrl() };
    result = await auth.signInWithOAuth({ provider, options });
  } catch (cause) {
    throw new AuthFlowError(NO_CONNECTION, { retryable: true, cause });
  }
  if (result.error) throw serviceError(result.error, START_FAILED);
}

/** Revoke the Supabase session on Supabase's side (best effort, bounded) and clear its storage. */
async function dropSupabaseSession(auth: GoTrueClient | null): Promise<void> {
  try {
    if (auth !== null) {
      await Promise.race([
        auth.signOut({ scope: 'local' }).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, DROP_TIMEOUT_MS)),
      ]);
    }
  } finally {
    purgeSupabaseStorage();
  }
}

function linkError(params: URLSearchParams): AuthFlowError | null {
  const error = params.get('error');
  if (error === null) return null;
  const code = params.get('error_code') ?? '';
  const description = (params.get('error_description') ?? '').toLowerCase();
  const expired = code === 'otp_expired' || description.includes('expired') || description.includes('invalid');
  return new AuthFlowError(expired ? LINK_EXPIRED : NOT_COMPLETED, { code: code || error });
}

/** Whether the client still holds the PKCE verifier of a sign-in started here. */
function hasVerifier(): boolean {
  return storage.getItem(`${STORAGE_PREFIX}-code-verifier`) !== null;
}

/**
 * The callback is ours only as a PKCE `code`, with the pending start and the verifier this browser
 * stored. A `token_hash` (verified with no verifier at all), tokens in the fragment (the implicit
 * flow), or a code without a sign-in started here are refused before Supabase is asked anything.
 */
function startedHere(url: URL): string {
  const params = url.searchParams;
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''));
  const pending = takePending();
  if (params.has('token_hash') || fragment.has('access_token') || fragment.has('refresh_token')) {
    throw new AuthFlowError(NOT_STARTED_HERE, { code: 'not_started_here' });
  }
  const code = params.get('code');
  if (code === null || code === '') throw new AuthFlowError(LINK_INCOMPLETE, { code: 'no_code' });
  if (!pending || !hasVerifier()) throw new AuthFlowError(NOT_STARTED_HERE, { code: 'not_started_here' });
  return code;
}

async function supabaseSession(auth: GoTrueClient, code: string): Promise<Session> {
  let result: { data: { session: Session | null }; error: { status?: number } | null };
  try {
    result = await auth.exchangeCodeForSession(code);
  } catch (cause) {
    throw new AuthFlowError(NO_CONNECTION, { retryable: true, cause });
  }
  if (result.error || !result.data.session) {
    if (result.error?.status === 429) throw new AuthFlowError(SESSION_MESSAGES.too_many, { status: 429 });
    if (result.error && (result.error.status === undefined || result.error.status === 0)) {
      throw new AuthFlowError(NO_CONNECTION, { retryable: true });
    }
    throw new AuthFlowError(LINK_EXPIRED, { status: result.error?.status });
  }
  return result.data.session;
}

/** What the callback ends with: signed in, or a question because someone else is signed in here. */
export type SignInResult =
  | { kind: 'done'; next: string }
  | { kind: 'confirm'; currentEmail: string | null; incomingEmail: string | null };

/** Is someone signed in on this browser now, and with which address? */
async function liveSession(): Promise<{ live: boolean; email: string | null }> {
  const live = currentUser() !== null || (!isScoped() && (await isPaired().catch(() => false)));
  if (!live) return { live: false, email: null };
  try {
    const res = await authedFetch('/v1/me', { headers: { Accept: 'application/json' } });
    if (!res.ok) return { live: res.status !== 401, email: null };
    const me = (await res.json()) as { email?: unknown };
    return { live: true, email: typeof me.email === 'string' ? me.email : null };
  } catch (error) {
    // The session of this browser is already gone: nothing to switch away from.
    if (error instanceof Unauthorized) return { live: false, email: null };
    return { live: true, email: null };
  }
}

const sameAddress = (a: string | null, b: string | null): boolean =>
  a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * On /login/callback: check that this browser started the sign-in (`startedHere`), finish the PKCE
 * round trip, drop the Supabase session from storage, and then:
 * - nobody is signed in here, or the same address is: exchange for a Yawmi session and resolve
 *   `done` with the path to go to (a same-origin path, `/` otherwise);
 * - someone else is signed in here: resolve `confirm` with both addresses and change nothing; the
 *   page asks, then calls `confirmSwitch` or `cancelSwitch`.
 * Throws `AuthFlowError`; when it is `retryable`, `retrySignIn` tries the exchange again.
 */
export async function completeSignIn(href: string = location.href): Promise<SignInResult> {
  const url = new URL(href, location.origin);
  let auth: GoTrueClient | null = null;
  try {
    const refused = linkError(url.searchParams) ?? linkError(new URLSearchParams(url.hash.replace(/^#/, '')));
    if (refused !== null) {
      storage.removeItem(PENDING_KEY);
      throw refused;
    }
    const code = startedHere(url);
    auth = await client();
    const session = await supabaseSession(auth, code);
    const expiresAt = session.expires_at ? session.expires_at * 1000 : Date.now() + (session.expires_in ?? 3600) * 1000;
    rememberSupabaseToken(session.access_token, expiresAt);
    const incomingEmail = session.user?.email ?? null;
    const current = await liveSession();
    if (current.live && !sameAddress(current.email, incomingEmail)) {
      return { kind: 'confirm', currentEmail: current.email, incomingEmail };
    }
    await exchangeSession(session.access_token);
  } finally {
    await dropSupabaseSession(auth);
  }
  return { kind: 'done', next: takeNext() };
}

/**
 * The person confirmed signing in as someone else over the live session: end that session first,
 * as a sign-out does (the device logged out on the server, so its push reminders stop; the
 * browser's push subscription dropped; the saved copies and drafts gone; the unsent events kept
 * in that person's own database), then exchange as the new person. Resolves with the path to go
 * to; the page then loads afresh, so nothing of the previous person stays in memory.
 */
export async function confirmSwitch(): Promise<string> {
  const token = supabaseAccessToken();
  if (token === null) throw new AuthFlowError(NEEDS_SIGN_IN);
  await endSessionBeforeSwitch();
  await exchangeSession(token);
  return takeNext();
}

/** The person kept the current session: the new sign-in is forgotten. Resolves with the path to go to. */
export function cancelSwitch(): string {
  forgetSupabaseToken();
  return takeNext();
}

/** Try the exchange again with the Supabase token of this tab (after a busy server or a race). */
export async function retrySignIn(): Promise<string> {
  const token = supabaseAccessToken();
  if (token === null) throw new AuthFlowError(NEEDS_SIGN_IN);
  await exchangeSession(token);
  return takeNext();
}

/**
 * Sign out: the device logout of `data/session.ts` (the server ends the session, this browser's
 * saved copies of the person go, their unsent events stay in their own database for their next
 * sign-in), and whatever Supabase may have left in storage.
 */
export async function signOut(options: LogoutOptions = {}): Promise<void> {
  try {
    await logout(options);
    forgetSupabaseToken();
  } finally {
    purgeSupabaseStorage();
  }
}
