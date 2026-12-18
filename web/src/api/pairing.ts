// Pairing by a one-time code: the request that exchanges the code for a new session, without touching the session of
// this tab, and its errors. Making the answer the current session (`commitPairing`) stays in api/auth.ts with the
// token. Apart from api/auth.ts, which the first load reads, because only the pairing page starts it (the first-load
// budget, tests/first-load-split.test.ts).

import { commitPairing, jsonHeaders, OutcomeUnknown, sessionTimeouts } from './auth';
import type { components } from './schema';

/** The browser pairing endpoint: under /v1/auth, the path the refresh cookie is scoped to, so the
 *  server sees the cookie of a session already on this browser (and revokes that device when the
 *  new session is another person's). /v1/devices/pair stays for clients without the cookie. */
const PAIR_URL = '/v1/auth/pair';
const PAIR_FAILED = 'تعذّر الإقران';

/** Pairing failed. `message` is Arabic and safe to show to the user. */
export class PairError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PairError';
  }
}

function pairErrorMessage(body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  return typeof detail === 'string' && detail !== '' ? detail : PAIR_FAILED;
}

/** How this device is listed among the paired devices: a device name, addressed to no one. */
const DEVICE_NAME = 'جهاز iPhone';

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

/** Exchange a one-time pairing code for a session on this device (cookie plus in-memory token). */
export async function pair(code: string, name?: string): Promise<void> {
  commitPairing(await requestPairing(code, name));
}
