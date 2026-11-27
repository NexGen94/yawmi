// Sign-in with an account, through Supabase Auth. `@supabase/auth-js` is imported on demand only
// (a dynamic import, its own chunk): the first load never carries it (tests/chunks.test.ts).
//
// Supabase only proves who the person is. Its session is exchanged at once for a Yawmi session
// (POST /v1/auth/session, `exchangeSession`), and then dropped: revoked on Supabase's side and
// removed from storage, so no Supabase token stays in localStorage. From then on the Yawmi refresh
// cookie carries the session, exactly as after pairing. The Supabase access token alone is kept in
// this tab's memory until it expires, for the one call that needs it later (the owner claim).
//
// PKCE: the code verifier must survive the round trip through the email or the provider, possibly
// into another tab, so the client keeps it in localStorage under `yawmi-sb*` until the exchange,
// which removes every such key.

import type { GoTrueClient, Session } from '@supabase/auth-js';

import { logout, type LogoutOptions } from '../data/session';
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

/** Send a one-time sign-in link to `email`. It opens /login/callback, which then goes to `next`. */
export async function signInWithEmail(email: string, next?: string): Promise<void> {
  const auth = await client();
  rememberNext(next);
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

async function supabaseSession(auth: GoTrueClient, url: URL): Promise<Session> {
  const params = url.searchParams;
  const code = params.get('code');
  const tokenHash = params.get('token_hash');
  const type = params.get('type');
  let result: { data: { session: Session | null }; error: { status?: number } | null };
  try {
    if (code !== null && code !== '') {
      result = await auth.exchangeCodeForSession(code);
    } else if (tokenHash !== null && tokenHash !== '' && type !== null) {
      result = await auth.verifyOtp({ token_hash: tokenHash, type: type as 'magiclink' | 'email' });
    } else {
      throw new AuthFlowError(LINK_INCOMPLETE);
    }
  } catch (cause) {
    if (cause instanceof AuthFlowError) throw cause;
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

/**
 * On /login/callback: finish the round trip (the PKCE code, or the token hash of an email
 * template), exchange the Supabase session for a Yawmi session, drop the Supabase session, and
 * resolve with the path to go to (a same-origin path, `/` otherwise). Throws `AuthFlowError`; when
 * it is `retryable`, `retrySignIn` tries the exchange again without a new link.
 */
export async function completeSignIn(href: string = location.href): Promise<string> {
  const url = new URL(href, location.origin);
  const refused = linkError(url.searchParams) ?? linkError(new URLSearchParams(url.hash.replace(/^#/, '')));
  if (refused !== null) {
    purgeSupabaseStorage();
    throw refused;
  }
  let auth: GoTrueClient | null = null;
  try {
    auth = await client();
    const session = await supabaseSession(auth, url);
    const expiresAt = session.expires_at ? session.expires_at * 1000 : Date.now() + (session.expires_in ?? 3600) * 1000;
    rememberSupabaseToken(session.access_token, expiresAt);
    await exchangeSession(session.access_token);
  } finally {
    await dropSupabaseSession(auth);
  }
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
