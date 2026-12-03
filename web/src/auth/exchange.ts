// The one call that takes a Supabase access token instead of a Yawmi one (api/yawmi/routes/account.py):
// POST /v1/auth/session turns it into a Yawmi session for this browser. Each refusal has its Arabic
// sentence here; a 409 is told apart by the X-Yawmi-Error header. No call links earlier data to an
// account (W2): the owner's is linked on the server by the operator.

import { sessionTimeouts } from '../api/auth';
import type { components } from '../api/schema';
import { browserDeviceName, establishSession, type Me } from './session';

const SESSION_URL = '/v1/auth/session';
const ERROR_HEADER = 'X-Yawmi-Error';

export const NO_CONNECTION = 'تعذّر الاتصال';
const TOO_MANY = 'محاولات كثيرة في وقت قصير. المحاولة ممكنة بعد قليل.';
const ACCOUNT_CHANGED = 'تغيّر الحساب أثناء الطلب. إعادة المحاولة متاحة.';

/** What a refused POST /v1/auth/session says. */
export const SESSION_MESSAGES = {
  unauthorized: 'تعذّر التحقق من الدخول، أو انتهت صلاحيته. الدخول من جديد يحلّ ذلك.',
  device_limit: 'بلغ هذا الحساب حدّ الأجهزة المقترنة. إلغاء جهاز قديم من الإعدادات يفسح مكاناً لهذا.',
  signup_closed: 'التسجيل بحسابات جديدة غير مفتوح الآن. الحسابات القائمة تدخل كما هي.',
  account_deleting: 'حذف هذا الحساب قيد الإكمال، ولا يمكن الدخول به الآن. يكتمل دون حاجة إلى أي إجراء آخر.',
  account_changed: ACCOUNT_CHANGED,
  too_many: TOO_MANY,
  failed: 'تعذّر الدخول الآن. إعادة المحاولة متاحة.',
} as const;

/** A refused or failed call. `message` is Arabic and safe to show; `retryable` says whether the same
 *  attempt may simply be made again (a busy server, a race, no connection). */
export class AuthFlowError extends Error {
  readonly status: number | undefined;
  readonly code: string | undefined;
  readonly retryable: boolean;

  constructor(message: string, options: { status?: number; code?: string; retryable?: boolean; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = 'AuthFlowError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable ?? false;
  }
}

function post(url: string, supabaseToken: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${supabaseToken}` },
    body: JSON.stringify(body),
    // Inside a session transition: never held for ever (re-review 2, S-1).
    signal: AbortSignal.timeout(sessionTimeouts.pairMs),
  });
}

async function send(url: string, supabaseToken: string, body: unknown): Promise<Response> {
  try {
    return await post(url, supabaseToken, body);
  } catch (cause) {
    // No answer: the request may have reached the server (the outcome is settled by the caller).
    throw new AuthFlowError(NO_CONNECTION, { retryable: true, cause, code: 'outcome_unknown' });
  }
}

function sessionRefusal(res: Response): AuthFlowError {
  const code = res.headers.get(ERROR_HEADER) ?? undefined;
  const status = res.status;
  if (status === 403 && code === 'signup_closed') return new AuthFlowError(SESSION_MESSAGES.signup_closed, { status, code });
  if (status === 401 || status === 403) return new AuthFlowError(SESSION_MESSAGES.unauthorized, { status });
  if (status === 409 && code === 'account_deleting') return new AuthFlowError(SESSION_MESSAGES.account_deleting, { status, code });
  if (status === 409 && code === 'device_limit') return new AuthFlowError(SESSION_MESSAGES.device_limit, { status, code });
  if (status === 409) return new AuthFlowError(SESSION_MESSAGES.account_changed, { status, code, retryable: true });
  if (status === 429) return new AuthFlowError(SESSION_MESSAGES.too_many, { status, retryable: true });
  return new AuthFlowError(SESSION_MESSAGES.failed, { status, retryable: true });
}

/**
 * Exchange a Supabase access token for a Yawmi session on this browser, stored exactly as pairing
 * stores one (`establishSession`). Throws `AuthFlowError`.
 */
export async function exchangeSession(supabaseToken: string): Promise<Me | null> {
  const deviceName = browserDeviceName();
  const res = await send(SESSION_URL, supabaseToken, {
    device_name: deviceName,
    kind: 'web',
  } satisfies components['schemas']['SessionRequest']);
  if (!res.ok) throw sessionRefusal(res);
  let body: Partial<components['schemas']['TokenPair']> | null = null;
  try {
    body = (await res.json()) as Partial<components['schemas']['TokenPair']>;
  } catch {
    body = null;
  }
  const token = body?.access_token;
  if (typeof token !== 'string' || token === '') throw new AuthFlowError(SESSION_MESSAGES.failed, { status: res.status, retryable: true });
  const deviceId = typeof body?.device_id === 'string' && body.device_id !== '' ? body.device_id : null;
  try {
    return await establishSession({ token, deviceId, deviceName });
  } catch (cause) {
    if (cause instanceof TypeError) throw new AuthFlowError(NO_CONNECTION, { retryable: true, cause });
    throw new AuthFlowError(SESSION_MESSAGES.failed, { retryable: true, cause });
  }
}
