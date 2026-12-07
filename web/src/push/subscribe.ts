// Web Push subscription for habit reminders. The notifications section of the settings
// (`pages/settings/NotificationsSection.tsx`) calls `enablePush()` from inside its click handler.
//
// iOS allows Web Push only for a web app added to the Home Screen and opened from its icon, and
// only from a user gesture. So the standalone check comes first, and
// `Notification.requestPermission()` is the first thing awaited, while the click still counts as
// a user activation; the server key is fetched only after that. The rotation after a 409
// `endpoint_taken` calls `subscribe()` later (after the first POST and up to 5 s of `unsubscribe()`);
// that the click's activation still counts then is not confirmed by WebKit, MDN or the W3C Push API.
// If it does not, the call fails with the usual error and a second tap works (nothing is subscribed).

import { authedFetch, authedFetchAs, UserChanged } from '../api/auth';
import { mayAct, scopeTicket, ticketHolds } from '../data/cache';
import { currentUser } from '../sync/scope';

export type PushOutcome = 'granted' | 'denied' | 'unsupported';

/** Shown by the caller when `enablePush()` returns `unsupported`. Neutral wording, no imperative. */
export const PUSH_UNSUPPORTED_MESSAGE = 'تُفعَّل التذكيرات بعد إضافة يومي إلى الشاشة الرئيسية';

/** Shown instead when the browser has no Push API and is not an iPhone or an iPad: the Home Screen is not the missing step. */
export const PUSH_UNAVAILABLE_MESSAGE = 'هذا المتصفح لا يدعم التذكيرات';

const KEY_URL = '/v1/push/vapid-public-key';
const SUBSCRIBE_URL = '/v1/push/subscribe';
const ERROR_HEADER = 'X-Yawmi-Error';
const ENDPOINT_TAKEN = 'endpoint_taken';

/** The server refused the key or the subscription. `message` is Arabic and safe to show. */
export class PushSetupError extends Error {
  readonly status: number | undefined;

  constructor(status?: number) {
    super('تعذّر تفعيل التذكيرات');
    this.name = 'PushSetupError';
    this.status = status;
  }
}

function isStandalone(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;
}

/** iOS and iPadOS allow Web Push only for an app opened from the Home Screen icon; desktop Chrome and
 *  Edge (and Android) allow it in the tab as well (R-handover m-9). iPadOS says «Macintosh», with touch. */
export function needsHomeScreen(): boolean {
  if (typeof navigator === 'undefined') return false;
  const { userAgent = '', maxTouchPoints = 0 } = navigator;
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

function pushSupported(): boolean {
  return (
    typeof Notification !== 'undefined' &&
    typeof Notification.requestPermission === 'function' &&
    typeof PushManager !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    navigator.serviceWorker !== undefined
  );
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=');
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sameKey(current: ArrayBuffer | null | undefined, wanted: Uint8Array): boolean {
  if (!current) return false;
  const a = new Uint8Array(current);
  return a.length === wanted.length && a.every((byte, i) => byte === wanted[i]);
}

async function serverKey(): Promise<Uint8Array<ArrayBuffer>> {
  const res = await authedFetch(KEY_URL);
  if (!res.ok) throw new PushSetupError(res.status);
  const body: unknown = await res.json().catch(() => null);
  const key = (body as { key?: unknown } | null)?.key;
  if (typeof key !== 'string' || key === '') throw new PushSetupError();
  return fromBase64Url(key);
}

/** Tied to `asUser`, the person who asked: a token of someone else sends nothing (`UserChanged`). */
function postSubscription(subscription: PushSubscription, asUser: string | null): Promise<Response> {
  const { endpoint, keys } = subscription.toJSON();
  return authedFetchAs(asUser, SUBSCRIBE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth } }),
  }).catch((error: unknown) => {
    throw error instanceof UserChanged ? new PushSetupError() : error;
  });
}

/** The server holds this endpoint for another account (not the device limit, a 409 with no header). */
function endpointTaken(res: Response): boolean {
  return res.status === 409 && res.headers.get(ERROR_HEADER) === ENDPOINT_TAKEN;
}

/** `unsubscribe()` bounded by `pushTimeouts.unsubscribeMs`: true only when the browser confirmed it.
 *  A timeout, `false` or an error all answer false. */
async function unsubscribeBounded(subscription: PushSubscription): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      subscription.unsubscribe(),
      new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), pushTimeouts.unsubscribeMs))),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask for notification permission and register this device's push subscription with the server.
 * Call it only from inside a click. `unsupported`: not opened from the Home Screen icon, or no
 * Push API (show `PUSH_UNSUPPORTED_MESSAGE`); `denied`: permission refused or dismissed, nothing
 * was sent. Throws `PushSetupError` (or a network `TypeError`) when the server step fails.
 *
 * When the server answers 409 with `X-Yawmi-Error: endpoint_taken`, the subscription this browser
 * reused belongs to another account (a previous person's, never released). The browser proves it
 * holds it by rotating it, once (`TAKEN_ROTATIONS`): `unsubscribe()` (bounded by
 * `pushTimeouts.unsubscribeMs`), `pushManager.subscribe()` again with the same options, and the new
 * subscription is posted. The call then throws `PushSetupError(409)` if the rotation cannot finish:
 * a failed or slow `unsubscribe`, the same endpoint again, or a second `endpoint_taken`. Any other
 * non-OK answer, a 409 without that header (the device limit) included, throws `PushSetupError`
 * with its status and rotates nothing.
 */
export async function enablePush(): Promise<PushOutcome> {
  if ((needsHomeScreen() && !isStandalone()) || !pushSupported()) return 'unsupported';
  // The person this subscription is for is decided at the click, in one synchronous step, so the
  // permission request stays the first `await` (user activation). A change of person while this
  // waits (a pairing, a switch, another tab) sends nothing under the next person (SEC-7).
  const ticket = scopeTicket();
  if (!mayAct()) throw new PushSetupError();
  const asUser = currentUser();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';

  const key = await serverKey();
  if (!ticketHolds(ticket)) throw new PushSetupError();
  const registration = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: key };
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription.options?.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe(options);

  if (!ticketHolds(ticket)) throw new PushSetupError();
  let res = await postSubscription(subscription, asUser);
  for (let rotation = 0; endpointTaken(res) && rotation < TAKEN_ROTATIONS; rotation += 1) {
    if (!ticketHolds(ticket)) throw new PushSetupError();
    if (!(await unsubscribeBounded(subscription))) throw new PushSetupError(res.status);
    const fresh = await registration.pushManager.subscribe(options);
    if (fresh.endpoint === subscription.endpoint) throw new PushSetupError(res.status);
    subscription = fresh;
    if (!ticketHolds(ticket)) throw new PushSetupError();
    res = await postSubscription(subscription, asUser);
  }
  if (!res.ok) throw new PushSetupError(res.status);
  return 'granted';
}

/**
 * Drop this browser's push subscription (issue #66): when the person on this browser changes, the
 * previous person's reminders must stop here. The server forgets the endpoint when that person's
 * device is logged out; this unsubscribes the browser side, so the endpoint is dead for anyone.
 * The next person subscribes again from the settings (a click), with a new endpoint. Never throws.
 */
export async function dropPushHere(): Promise<void> {
  const drop = async (): Promise<void> => {
    if (typeof navigator === 'undefined' || navigator.serviceWorker === undefined) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  };
  // Bounded (re-review 2, S-1): a push service that does not answer must not hold the transition.
  // The server-side logout has already removed the device's subscriptions; nothing is logged.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([drop(), new Promise<void>((resolve) => (timer = setTimeout(resolve, pushTimeouts.unsubscribeMs)))]);
  } catch {
    // no push here, or the browser refused: nothing was bound to it
  } finally {
    clearTimeout(timer);
  }
}

/** The time limit of `dropPushHere` and of the `unsubscribe()` of a rotation. Mutable for tests only. */
export const pushTimeouts = { unsubscribeMs: 5_000 };

/** How many times `enablePush` rotates a subscription the server holds for another account. */
export const TAKEN_ROTATIONS = 1;

/** Show `n` on the app icon (0 clears it) where the Badging API exists; silent elsewhere. */
export async function setBadge(n: number): Promise<void> {
  try {
    if (n > 0) await navigator.setAppBadge?.(n);
    else await navigator.clearAppBadge?.();
  } catch {
    // no badge permission or no API: the badge is a nicety
  }
}
