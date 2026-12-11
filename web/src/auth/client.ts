// Sign-in with an account, through Supabase Auth. `@supabase/auth-js` is imported on demand only
// (a dynamic import, its own chunk): the first load never carries it (tests/chunks.test.ts).
//
// Supabase only proves who the person is. Its session is exchanged at once for a Yawmi session
// (POST /v1/auth/session, `exchangeSession`), and then dropped: revoked on Supabase's side and
// removed from storage, so no Supabase token stays in localStorage. From then on the Yawmi refresh
// cookie carries the session, exactly as after pairing. The Supabase access token alone is kept in
// this tab's memory until it expires, for the steps of the same sign-in that need it later (the
// question about another person already signed in here).
//
// PKCE, for the email link too: the code verifier must survive the round trip through the email or
// the provider, possibly into another tab, so the client keeps it in localStorage under `yawmi-sb*`
// until the exchange, which removes every such key. A callback this browser did not start (no
// pending start, no verifier, a `token_hash`, tokens in the fragment) is refused: it could sign the
// person into someone else's account (security review of PR 75, M1).

import type { GoTrueClient, Session } from '@supabase/auth-js';

import { becomeSignedIn, logout, type LogoutOptions, type SignedInHere, whoIsSignedInHere } from '../data/session';
import { currentUser, onExternalUserChange, syncScope } from '../sync/scope';
import { authConfig, type Provider, signupOpen } from './config';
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
const CAPTCHA_REFUSED = 'لم تقبل الخدمة التحقق الآلي. إكماله من جديد ثم الإرسال متاحان.';
const START_FAILED = 'تعذّر بدء الدخول. إعادة المحاولة متاحة.';
const NEEDS_SIGN_IN = 'الدخول يحتاج بدءاً جديداً من صفحة الدخول.';
// A mail app opens a link in its own viewer or another browser, where the sign-in this browser started is not
// found: the sentence says the one thing that fixes it (W18 L2, H9), impersonal like the rest.
const NOT_STARTED_HERE = 'يُفتح رابط البريد في المتصفح نفسه الذي طُلب منه الدخول، لا من داخل تطبيق البريد. ويمكن طلب رابط جديد من صفحة الدخول.';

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
      if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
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

/** What the form says after a send, whether the address has an account or not (W18 fix round 3):
 *  with sign-up closed Supabase refuses a link for an unknown address, and saying so would tell
 *  anyone which addresses have an account. The page shows it in the same notice as a sent link. */
export const SENT_IF_ACCOUNT = 'إن كان للعنوان حساب فقد أُرسل رابط الدخول';

type ServiceError = { status?: number; code?: string; message?: string };

/** Supabase answers that would tell whether an address has an identity (W18 fix rounds 3 and 4):
 *  - the new-user refusal while sign-up is closed (`shouldCreateUser: false`): 422 with code
 *    `signup_disabled`, or the message "Signups not allowed for otp" (code `otp_disabled` on
 *    current versions). A bare `otp_disabled` with another message means email sign-in is off for
 *    the whole project, which is not about the address: it stays a failed send.
 *  - 429 `over_email_send_rate_limit`: the resend gap and the hourly email cap are checked only
 *    after Supabase found the identity (an unknown address is refused before, with the 422), so
 *    it too says the address has an account. */
function revealsAccount(error: ServiceError): boolean {
  if (error.status === 422) return error.code === 'signup_disabled' || /signups not allowed for otp/i.test(error.message ?? '');
  return error.status === 429 && error.code === 'over_email_send_rate_limit';
}

function serviceError(error: ServiceError | null | undefined, fallback: string): AuthFlowError {
  // Supabase's code for a CAPTCHA token it could not verify (docs: Auth error codes, `captcha_failed`).
  if (error?.code === 'captcha_failed') return new AuthFlowError(CAPTCHA_REFUSED, { status: error.status, code: error.code, retryable: true });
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
 *  `code` this browser alone can exchange). It opens /login/callback, which then goes to `next`.
 *  `captchaToken` (single use) is sent only when given: no key at all when the CAPTCHA is off. */
export async function signInWithEmail(email: string, next?: string, captchaToken?: string): Promise<void> {
  const auth = await client();
  rememberNext(next);
  markPending();
  let result: Awaited<ReturnType<GoTrueClient['signInWithOtp']>>;
  try {
    const options = { emailRedirectTo: callbackUrl(), shouldCreateUser: signupOpen() };
    result = await auth.signInWithOtp({ email, options: captchaToken === undefined ? options : { ...options, captchaToken } });
  } catch (cause) {
    throw new AuthFlowError(NO_CONNECTION, { retryable: true, cause });
  }
  if (result.error && revealsAccount(result.error)) {
    throw new AuthFlowError(SENT_IF_ACCOUNT, { status: result.error.status, code: result.error.code, retryable: false });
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

const sameAddress = (a: string | null, b: string | null): boolean =>
  a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The sign-in waiting for an answer to the question (another person is signed in here). */
let asked: { here: SignedInHere; incomingEmail: string | null } | null = null;

/**
 * Decide, with the Supabase token of this tab, between signing in now and asking first: nobody is
 * signed in here, or the same address is, then `becomeSignedIn` runs at once; someone else is,
 * then nothing changes and the page asks (`confirm`, with both addresses).
 */
async function proceed(incomingEmail: string | null): Promise<SignInResult> {
  const token = supabaseAccessToken();
  if (token === null) throw new AuthFlowError(NEEDS_SIGN_IN);
  const here = await whoIsSignedInHere();
  const same = here.live && sameAddress(here.email, incomingEmail);
  if (here.live && !same) {
    asked = { here, incomingEmail };
    return { kind: 'confirm', currentEmail: here.email, incomingEmail };
  }
  await becomeSignedIn(here, same, () => exchangeSession(token));
  forgetSignIn();
  return { kind: 'done', next: takeNext() };
}

/** The address of the sign-in held in this tab, for a retry that asks again. */
let incoming: string | null = null;

/** Everything this tab holds of a sign-in that was exchanged, kept for no one (SEC-5 round 4): the
 *  callback goes on with an in-app route change, not a fresh load, so without this the new person's
 *  Supabase token and address would stay in memory until the token expires, through any sign-out.
 *  Only after the exchange succeeded: until then the token belongs to a sign-in still in progress
 *  here, and a retry (even one that must ask again, re-review S-A) needs it. */
function forgetSignIn(): void {
  incoming = null;
  asked = null;
  forgetSupabaseToken();
}

// Another tab signed out (SEC-5 round 5): the person this tab's sign-in was about is gone, and on a shared
// browser the next person's retry on this page must not exchange the previous person's token. Sign-outs
// only: this tab's own switch never fires an external change (the end of the previous session inside it
// keeps the token for a retry of the exchange), and a change to another person reloads the tab.
onExternalUserChange((user) => {
  if (user === null) forgetSignIn();
});

/**
 * On /login/callback: check that this browser started the sign-in (`startedHere`), finish the PKCE
 * round trip, drop the Supabase session from storage, and then go through `proceed`: signed in
 * (`done`, with the path to go to: a same-origin path, `/` otherwise), or a question when someone
 * else is signed in here (`confirm`). Every way of becoming signed in ends in `becomeSignedIn`
 * (data/session.ts). Throws `AuthFlowError` or `SessionChanged`; when retryable, `retrySignIn`
 * tries again, asking again if needed.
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
    incoming = session.user?.email ?? null;
  } finally {
    await dropSupabaseSession(auth);
  }
  return proceed(incoming);
}

/**
 * The person confirmed signing in as someone else over the live session: `becomeSignedIn` ends that
 * session first (device logged out on the server, so its reminders stop; push dropped; per-person
 * data cleared; unsent events kept for that person), then exchanges as the new person. Resolves
 * with the path to go to; the page then loads afresh, so nothing of the previous person stays in
 * memory.
 */
export async function confirmSwitch(): Promise<string> {
  // Read the stored person first (SEC-5 round 7): a sign-out in another tab that no event reached here
  // is found now, and it forgets the token below, before it is read.
  syncScope();
  const token = supabaseAccessToken();
  if (token === null || asked === null) throw new AuthFlowError(NEEDS_SIGN_IN);
  const { here } = asked;
  // The question was about the session `here` named. Another person in force now makes it void.
  if (currentUser() !== here.user) {
    forgetSignIn();
    throw new AuthFlowError(NEEDS_SIGN_IN);
  }
  asked = null;
  await becomeSignedIn(here, false, () => exchangeSession(token));
  forgetSignIn();
  return takeNext();
}

/** The person kept the current session: the new sign-in is forgotten. Resolves with the path to go to. */
export function cancelSwitch(): string {
  asked = null;
  incoming = null;
  forgetSupabaseToken();
  return takeNext();
}

/** Try again with the Supabase token of this tab (after a busy server or a race). Asks again when
 *  someone else is signed in here by now (re-review S-A). */
export function retrySignIn(): Promise<SignInResult> {
  syncScope(); // a sign-out no event announced forgets the token before `proceed` reads it
  return proceed(incoming);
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
