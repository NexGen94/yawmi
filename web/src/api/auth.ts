// Authentication for the web client.
//
// The access token lives in module memory only: nothing sensitive reaches localStorage or
// IndexedDB. The long-lived refresh token is an HttpOnly cookie (`yawmi_rt`, Path=/v1/auth) that
// script cannot read; the browser attaches it to POST /v1/auth/refresh. The server rotates it on
// every refresh (a replayed token is refused), so two refreshes must never run at once with the
// same cookie. That is why a single in-flight refresh is shared by every request that sees a 401,
// and why the refresh also holds a Web Lock: other tabs share the cookie jar (each keeps its own
// in-memory token), so a refresh in one tab waits until another tab's rotation has landed.

import { LockTimeout, withLock } from '../lib/locks';
import { isAbortOrTimeout } from '../lib/timeout';
import { followTokenUser, scopeGeneration, setCurrentUser, userFromToken } from '../sync/scope';
import type { components } from './schema';

const REFRESH_URL = '/v1/auth/refresh';
/** The browser pairing endpoint: under /v1/auth, the path the refresh cookie is scoped to, so the
 *  server sees the cookie of a session already on this browser (and revokes that device when the
 *  new session is another person's). /v1/devices/pair stays for clients without the cookie. */
const PAIR_URL = '/v1/auth/pair';
const LOGOUT_URL = '/v1/auth/logout';
const PAIR_FAILED = 'تعذّر الإقران';
/** The server did not confirm the sign-out in time: nothing was changed, and it can be tried again. */
export const LOGOUT_TOO_SLOW = 'لم يصل ردّ الخادم على إنهاء الجلسة في الوقت المحدد، فلم يتغيّر شيء. إعادة المحاولة متاحة.';
/** Cross-tab lock name for the cookie rotation. */
const REFRESH_LOCK = 'yawmi-auth-refresh';

/**
 * Bounds on the refresh, in milliseconds. The request is bounded because it runs under the
 * cross-tab lock; the wait is longer than one request, so a tab only gives up on a holder that is
 * stuck (suspended or frozen), not on one that is merely slow. Mutable for tests only.
 */
export const refreshTimeouts = { requestMs: 15_000, lockWaitMs: 20_000 };

let accessToken: string | null = null;
let lastDeviceId: string | null = null;
let refreshing: Promise<void> | null = null;

export function getLastDeviceId(): string | null {
  return lastDeviceId;
}

export function setLastDeviceId(id: string | null): void {
  lastDeviceId = id;
}

/** Why the session ended: `revoked` only when the server says that this device was revoked. Any other
 *  refusal (the cookie expired, was cleared or was already rotated) is `refused`. */
export type UnauthorizedReason = 'revoked' | 'refused';
export type UnauthorizedListener = (reason: UnauthorizedReason) => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(reason: UnauthorizedReason): void {
  for (const listener of unauthorizedListeners) {
    try {
      listener(reason);
    } catch {
      // ignore
    }
  }
}

export function setAccessToken(token: string): void {
  accessToken = token;
}

export function clearAccessToken(): void {
  accessToken = null;
}

/** Whether this tab holds an access token now (after a pairing, a sign-in or a refresh). */
export function hasAccessToken(): boolean {
  return accessToken !== null;
}

/** The user the token in memory names (its `uid`), or null. */
export function tokenUser(): string | null {
  return userFromToken(accessToken);
}

/**
 * The token in memory does not belong to the person whose data the request carries: another tab
 * signed in as someone else (the cookie jar is shared) and a refresh picked that up, or the data is
 * from before accounts and the token names an account. Nothing was sent; the caller keeps the data.
 */
export class UserChanged extends Error {
  constructor() {
    super('the session does not belong to the owner of this data');
    this.name = 'UserChanged';
  }
}

/**
 * Fails closed (security review of PR 75). `asUser` is the person whose data is about to be sent,
 * or null for the unscoped data of the time before accounts. The token must name exactly that
 * person; unscoped data goes only with a token that names nobody (a session from before accounts
 * on the same device), never with an account's token: it leaves only after `adoptUser` moved it
 * into the owner's database. A missing `asUser` is a programming error.
 */
function checkUser(asUser: string | null): void {
  if (asUser === undefined) throw new TypeError('authedFetchAs: the user whose data is sent must be named');
  const actual = userFromToken(accessToken);
  if (actual !== asUser) throw new UserChanged();
}

/** The session cannot be recovered (no valid refresh cookie). The app should show the pairing screen. */
export class Unauthorized extends Error {
  constructor(message = 'Unauthorized') {
    super(message);
    this.name = 'Unauthorized';
  }
}

/**
 * The refresh could not be completed for a reason that says nothing about the session: a 5xx or
 * 429 from the server or its proxy, a reply that is not a token, no answer within
 * `refreshTimeouts.requestMs`, or another tab holding the refresh longer than
 * `refreshTimeouts.lockWaitMs`. The token is kept and the caller may simply try again later.
 * (A network failure is not wrapped: it stays a `TypeError`.)
 */
export class RefreshError extends Error {
  /** The HTTP status, or `undefined` for a malformed 200. */
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'RefreshError';
    this.status = status;
  }
}

/**
 * The request may have reached the server, but no answer came (a timeout, a dropped connection):
 * whether the new session exists is unknown. Never taken for "nothing happened" when someone was
 * signed in before: the outcome is settled first (`settleUnknownOutcome` in data/session.ts).
 */
export class OutcomeUnknown extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'OutcomeUnknown';
  }
}

/** Whether `error` says the outcome of a session request is unknown. */
export function isOutcomeUnknown(error: unknown): boolean {
  if (error instanceof OutcomeUnknown) return true;
  if ((error as { code?: unknown } | null)?.code === 'outcome_unknown') return true;
  return (error as { cause?: unknown } | null)?.cause instanceof OutcomeUnknown;
}

/** Pairing failed. `message` is Arabic and safe to show to the user. */
export class PairError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PairError';
  }
}

/** Sign-out failed. `message` is Arabic and safe to show to the user. */
export class LogoutError extends Error {
  readonly status: number | undefined;

  constructor(message = 'تعذّر تسجيل الخروج', status?: number) {
    super(message);
    this.name = 'LogoutError';
    this.status = status;
  }
}

const jsonHeaders = (): Headers => new Headers({ 'Content-Type': 'application/json' });

async function readAccessToken(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json();
    const token = (body as { access_token?: unknown } | null)?.access_token;
    return typeof token === 'string' && token !== '' ? token : null;
  } catch {
    return null;
  }
}

async function requestRefresh(): Promise<void> {
  // A network failure (TypeError) is deliberately not turned into Unauthorized: being offline
  // says nothing about whether the session is still valid. The same goes for a 5xx or 429.
  const startedFor = scopeGeneration();
  let res: Response;
  try {
    res = await fetch(REFRESH_URL, {
      method: 'POST',
      credentials: 'include',
      headers: jsonHeaders(),
      body: '{}',
      signal: AbortSignal.timeout(refreshTimeouts.requestMs),
    });
  } catch (error) {
    if (isAbortOrTimeout(error)) throw new RefreshError('refresh: no answer in time');
    throw error;
  }
  // The person changed while the refresh was out (a sign-in, a pairing, a sign-out): its answer was
  // about the previous session's cookie. Nothing of it applies: no token is set, no wipe is started
  // (re-review M-B). The caller may simply try again.
  if (scopeGeneration() !== startedFor) throw new RefreshError('refresh: the session changed meanwhile');
  // Only a refusal by the server means the cookie is dead (invalid, rotated away, or the device
  // was revoked); then drop the token and let the app show the pairing screen.
  if (res.status === 401 || res.status === 403) {
    clearAccessToken();
    notifyUnauthorized(res.headers.get('X-Yawmi-Session') === 'revoked' ? 'revoked' : 'refused');
    throw new Unauthorized();
  }
  if (!res.ok) throw new RefreshError(`refresh failed: HTTP ${res.status}`, res.status);
  const token = await readAccessToken(res);
  if (token === null) throw new RefreshError('refresh: the reply carries no access token');
  if (scopeGeneration() !== startedFor) throw new RefreshError('refresh: the session changed meanwhile');
  // The cookie may now be another person's (a sign-in in another tab): this tab follows, the scope
  // first and then the token, as everywhere else.
  followTokenUser(userFromToken(token));
  setAccessToken(token);
}

function refresh(): Promise<void> {
  refreshing ??= withLock(REFRESH_LOCK, requestRefresh, { waitMs: refreshTimeouts.lockWaitMs })
    .catch((error: unknown) => {
      if (error instanceof LockTimeout) throw new RefreshError('refresh: another tab is still refreshing');
      throw error;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

function send(input: RequestInfo | URL, init: RequestInit | undefined, token: string | null): Promise<Response> {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (token === null) headers.delete('Authorization');
  else headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}

/**
 * `fetch` with the bearer token. Without a token it refreshes first (shared, as below). On a 401 it refreshes the token once (shared by concurrent
 * callers), replays the request once, and throws `Unauthorized` if the session is still refused.
 * If the refresh fails for a reason that does not condemn the session it throws a `RefreshError`
 * (or the network `TypeError`) and keeps the token.
 *
 * Because the request may be sent twice, `init.body` must be replayable: a string, `Blob`,
 * `ArrayBuffer`, `FormData` or `URLSearchParams`. A `ReadableStream` is consumed by the first
 * send, so it is rejected up front. A `Request` input is cloned, so its own body is fine.
 */
export function authedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetchWithToken(input, init, null);
}

/**
 * `authedFetch` for a request that carries one person's data (the outbox). Before each send, the
 * first and the replay after a refresh, the token must name `asUser` (see `checkUser`): otherwise
 * it throws `UserChanged` and sends nothing. `asUser` is required; null means the unscoped data of
 * the time before accounts.
 */
export function authedFetchAs(asUser: string | null, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (asUser === undefined) return Promise.reject(new TypeError('authedFetchAs: the user whose data is sent must be named'));
  return fetchWithToken(input, init, () => checkUser(asUser));
}

/**
 * One request with the token in memory as it is, never refreshed: after a pairing replaced the
 * refresh cookie, a refresh would bring the new person's token. Sent only when the token names
 * `asUser`; otherwise `UserChanged`, and nothing is sent.
 */
export function fetchWithCurrentToken(asUser: string | null, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (accessToken === null || userFromToken(accessToken) !== asUser) return Promise.reject(new UserChanged());
  return send(input, init, accessToken);
}

async function fetchWithToken(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  guard: (() => void) | null,
): Promise<Response> {
  if (typeof ReadableStream !== 'undefined' && init?.body instanceof ReadableStream) {
    throw new Error('authedFetch: a ReadableStream body cannot be replayed after a token refresh');
  }
  // A Request body can be read only once, so keep an unread copy for the replay.
  const replay = input instanceof Request ? input.clone() : input;
  // No token yet (every cold load: the token lives in memory only): get one before sending, so a
  // page's parallel reads share one refresh instead of each collecting a 401 first. The 401 path
  // below stays for a token that expires mid-session.
  if (accessToken === null) await refresh();
  guard?.();
  const usedToken = accessToken;

  const first = await send(input, init, usedToken);
  if (first.status !== 401) return first;

  // If the token was already renewed while this request was in flight, its 401 is stale: replay
  // with the new token instead of rotating the refresh cookie again.
  if (accessToken === null || accessToken === usedToken) await refresh();
  guard?.();

  const second = await send(replay, init, accessToken);
  if (second.status === 401) {
    clearAccessToken();
    notifyUnauthorized('refused');
    throw new Unauthorized();
  }
  return second;
}

function pairErrorMessage(body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  return typeof detail === 'string' && detail !== '' ? detail : PAIR_FAILED;
}

/** How this device is listed among the paired devices: a device name, addressed to no one. */
const DEVICE_NAME = 'جهاز iPhone';

/**
 * Time limits of the session calls that run inside a transition (security re-review 2 of PR 75,
 * S-1): a hung request must never hold the transition queue. Mutable for tests only.
 */
export const sessionTimeouts = { pairMs: 15_000, logoutMs: 8_000 };

/** The answer of a pairing: the new session, not yet made the current one (see `commitPairing`). */
export interface PairedSession {
  token: string;
  deviceId: string | null;
}

/**
 * Exchange a one-time pairing code for a new session (the server sets its refresh cookie) without
 * touching the session of this tab: the token is returned, not stored. A wrong or expired code
 * throws `PairError` and changes nothing here, so a pairing over someone's session can check the
 * code before that session is ended (re-review 2, S-2).
 */
export async function requestPairing(code: string, name?: string): Promise<PairedSession> {
  let res: Response;
  const deviceName = name ?? DEVICE_NAME;
  try {
    res = await fetch(PAIR_URL, {
      method: 'POST',
      credentials: 'include',
      headers: jsonHeaders(),
      body: JSON.stringify({ code, name: deviceName, kind: 'web' } satisfies components['schemas']['PairRequest']),
      signal: AbortSignal.timeout(sessionTimeouts.pairMs),
    });
  } catch (cause) {
    // It may have reached the server: a PairError whose cause says the outcome is unknown.
    throw new PairError(PAIR_FAILED, { cause: new OutcomeUnknown(PAIR_FAILED, { cause }) });
  }

  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new PairError(pairErrorMessage(body));
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    throw new PairError(PAIR_FAILED);
  }
  const token = (body as { access_token?: unknown } | null)?.access_token;
  const deviceId = (body as { device_id?: unknown } | null)?.device_id;
  if (typeof token !== 'string' || token === '') throw new PairError(PAIR_FAILED);
  return { token, deviceId: typeof deviceId === 'string' && deviceId !== '' ? deviceId : null };
}

/** Make a paired session the current one: the person's scope first, in the same tick as the token
 *  (see `establishSession`), then the device id. */
export function commitPairing(session: PairedSession): void {
  const named = userFromToken(session.token);
  if (named !== null) setCurrentUser(named);
  setAccessToken(session.token);
  if (session.deviceId !== null) lastDeviceId = session.deviceId;
  askPersistentStorage();
}

/**
 * Ask the browser not to evict this site's storage (the outbox lives in IndexedDB). Not awaited:
 * some browsers prompt, and a session must not wait on that. The two ways it can fail are handled
 * where each happens: a synchronous throw of the call (no API, blocked storage) by the `try`, a
 * refused promise by its own `.catch`.
 */
export function askPersistentStorage(): void {
  let request: Promise<boolean> | undefined;
  try {
    request = globalThis.navigator?.storage?.persist?.();
  } catch {
    return;
  }
  request?.catch(() => undefined);
}

/** Exchange a one-time pairing code for a session on this device (cookie plus in-memory token). */
export async function pair(code: string, name?: string): Promise<void> {
  commitPairing(await requestPairing(code, name));
}

/**
 * Revoke the device session on the server (POST /v1/auth/logout) and discard the in-memory access token.
 * Access token is cleared only after server confirms (2xx). Throws LogoutError on failure.
 */
export async function logout(): Promise<void> {
  let res: Response;
  try {
    res = await fetch(LOGOUT_URL, {
      method: 'POST',
      credentials: 'include',
      headers: jsonHeaders(),
      body: '{}',
      signal: AbortSignal.timeout(sessionTimeouts.logoutMs),
    });
  } catch (cause) {
    // No answer in time (re-review 2, S-1) or no connection: the session is not known to be ended.
    throw new LogoutError(isAbortOrTimeout(cause) ? LOGOUT_TOO_SLOW : 'تعذّر تسجيل الخروج');
  }

  if (!res.ok) {
    throw new LogoutError('تعذّر تسجيل الخروج', res.status);
  }

  clearAccessToken();
  lastDeviceId = null;
}
