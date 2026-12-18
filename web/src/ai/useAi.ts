// How a screen calls the AI (design section 10): one call, five answers, and the consent asked for
// at the moment it is missing. The browser sends the question and the range, nothing else: the
// server builds the sources.

import { type ComponentChildren, h } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { RefreshError, Unauthorized, UserChanged } from '../api/auth';
import { api } from '../api/client';
import type { components } from '../api/schema';
import { HttpError } from '../api/unwrap';
import { mayAct, type ScopeTicket, scopeFetch, scopeTicket, ticketHolds } from '../data/cache';
import { OFFLINE_NOTE } from '../lib/notes';
import { isAbortOrTimeout } from '../lib/timeout';
import { ConsentDialog } from './ConsentDialog';
import { consentChanged } from './consent-events';
import { UNAVAILABLE_TEXT } from './lines';
import type { Provider } from './providers';

type ConsentOut = components['schemas']['ConsentOut'];

export { PROVIDER_LABELS, type Provider } from './providers';

export type AiResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'consent_required' }
  | { kind: 'offline' }
  /** `code`: the server's code of a 503 (`ai_not_configured`, `ai_disabled`, `ai_global_limit`), so a screen can tell the
   *  service that is not open yet apart from a passing failure. No other status carries one. */
  | { kind: 'unavailable'; message: string; code?: string }
  | { kind: 'refused'; message: string }
  | { kind: 'limited'; message: string };

/** The code the server gives a call that needs a consent (`errors[0].type`). */
export const CONSENT_REQUIRED = 'ai_consent_required';
/** The two codes of a 429 from the AI meter (`errors[0].type`): the daily quota is spent, or the
 *  requests are too close together. The server's text (`detail`) is what the screen shows. */
export const AI_QUOTA_EXCEEDED = 'ai_quota_exceeded';
export const AI_RATE_LIMITED = 'ai_rate_limited';

/** A refused AI call: the status, the words of the server (`detail`) and its code. */
export class AiHttpError extends HttpError {
  readonly detail: string | undefined;
  readonly code: string | undefined;

  constructor(status: number, detail?: string, code?: string) {
    super(status);
    this.name = 'AiHttpError';
    this.detail = detail;
    this.code = code;
  }
}

interface Reply<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** The error of a call that was refused: the status, and the words and code of the server's body. */
export function aiError(result: { error?: unknown; response: Response }): AiHttpError {
  const body = result.error as { detail?: unknown; errors?: { type?: unknown }[] } | undefined;
  const detail = typeof body?.detail === 'string' && body.detail !== '' ? body.detail : undefined;
  const code = typeof body?.errors?.[0]?.type === 'string' ? body.errors[0].type : undefined;
  return new AiHttpError(result.response.status, detail, code);
}

/** The data of an openapi-fetch result, or a thrown `AiHttpError` that keeps what the server said. */
export function unwrapAi<T>(result: Reply<T>): T {
  if (result.response.ok && result.data !== undefined) return result.data;
  throw aiError(result);
}

const online = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

/** Runs `call` and sorts what comes back: the value, a missing consent (403 `ai_consent_required`),
 *  no connection, a refusal of the request (422), a limit of the AI meter (429 with one of its two
 *  codes), or an unavailable service (any other HTTP error, a dead session, or a token refresh
 *  that failed for a passing reason), each with the words of the server when it gave some. Any
 *  other 429 (the edge's own, a plain-text body) stays an unavailable service. Nothing is sent while the browser is offline. */
export async function callAi<T>(call: () => Promise<T>): Promise<AiResult<T>> {
  if (!online()) return { kind: 'offline' };
  try {
    return { kind: 'ok', value: await call() };
  } catch (error: unknown) {
    if (error instanceof TypeError || isAbortOrTimeout(error)) return { kind: 'offline' };
    if (error instanceof AiHttpError) {
      const message = error.detail ?? UNAVAILABLE_TEXT;
      if (error.status === 403 && error.code === CONSENT_REQUIRED) return { kind: 'consent_required' };
      if (error.status === 422) return { kind: 'refused', message };
      if (error.status === 429 && (error.code === AI_QUOTA_EXCEEDED || error.code === AI_RATE_LIMITED)) {
        return { kind: 'limited', message };
      }
      if (error.status === 503 && error.code !== undefined) return { kind: 'unavailable', message, code: error.code };
      return { kind: 'unavailable', message };
    }
    // A refresh that failed for a passing reason (5xx, no answer in time, another tab holding it)
    // says nothing about the AI: the call simply could not go out now (R-handover M-5).
    // `UserChanged`: a send tied to one person (`scopeFetch`) found another person's token after a
    // refresh and sent nothing (SEC-5 round 5): the same generic answer, nothing of the text left.
    if (error instanceof Unauthorized || error instanceof RefreshError || error instanceof UserChanged || error instanceof HttpError) {
      return { kind: 'unavailable', message: UNAVAILABLE_TEXT };
    }
    throw error;
  }
}

export interface RunOptions {
  /** Open the consent dialog when the consent is missing (default). With `false` the missing
   *  consent is only returned, and the screen shows its «تفعيل الذكاء الاصطناعي» button. */
  prompt?: boolean;
}

export interface UseAi {
  /** `callAi`, and when the consent is missing the dialog: «موافقة» puts the consent and repeats
   *  `call` once; «ليس الآن» ends with `consent_required`. Resolves when that is settled. */
  run<T>(call: () => Promise<T>, options?: RunOptions): Promise<AiResult<T>>;
  /** Render this once on the screen: it is the consent dialog (nothing while it is closed). */
  dialog: ComponentChildren;
}

interface Waiting {
  call: () => Promise<unknown>;
  settle(result: AiResult<unknown>): void;
  /** The person who asked and the `fetch` tied to them, taken when the question started (SEC-5 round 6):
   *  the consent is put for them or not at all, and a question is never repeated for someone else. */
  ticket: ScopeTicket;
  fetch: ReturnType<typeof scopeFetch>;
}

const GRANT_FAILED = 'تعذّر حفظ الموافقة؛ يمكن المحاولة ثانية';
const MISMATCH = 'المزوّد تغيّر؛ الاسم المعروض هو المزوّد الحالي';

export function useAi(): UseAi {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = useRef<Waiting | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // A question still waiting on the dialog of a view that is gone ends without a consent, so its caller is not
      // left waiting (V3-10A: the conversation outlives the panel that asked).
      const current = waiting.current;
      waiting.current = null;
      current?.settle({ kind: 'consent_required' });
    };
  }, []);

  // The read is the asking person's (V3-12): it goes out with their `fetch`, and a reply that lands after the
  // person changed is dropped, so the next person's page never shows the provider or the error of the one before.
  const loadProvider = useCallback(async (scope: Pick<Waiting, 'ticket' | 'fetch'>): Promise<void> => {
    try {
      const read = await api.GET('/v1/ai/consent', { fetch: scope.fetch });
      if (!alive.current || !ticketHolds(scope.ticket)) return;
      if (read.data !== undefined) setProvider(read.data.provider);
      else setError(GRANT_FAILED);
    } catch {
      if (alive.current && ticketHolds(scope.ticket)) setError(online() ? GRANT_FAILED : OFFLINE_NOTE);
    }
  }, []);

  const run = useCallback(
    async <T>(call: () => Promise<T>, options: RunOptions = {}): Promise<AiResult<T>> => {
      const ticket = scopeTicket();
      const fetch = scopeFetch();
      const first = await callAi(call);
      // The person changed while the call was out: A's reply is not handed over, and the consent dialog does
      // not open for B. `consent_required` is what `grant` answers for a failed ticket; each caller shows it.
      if (!ticketHolds(ticket)) return { kind: 'consent_required' };
      // No dialog can open for a view that is gone: the caller shows the consent notice in its place.
      if (first.kind !== 'consent_required' || options.prompt === false || !alive.current) return first;
      // One question at a time: an older one that still waits ends without a consent.
      waiting.current?.settle({ kind: 'consent_required' });
      return new Promise<AiResult<T>>((resolve) => {
        waiting.current = { call, settle: (result) => resolve(result as AiResult<T>), ticket, fetch };
        setProvider(null);
        setError(null);
        setBusy(false);
        setOpen(true);
        void loadProvider({ ticket, fetch });
      });
    },
    [loadProvider],
  );

  const later = (): void => {
    const current = waiting.current;
    waiting.current = null;
    setOpen(false);
    current?.settle({ kind: 'consent_required' });
  };

  const grant = async (personalText: boolean): Promise<void> => {
    const current = waiting.current;
    if (!current || provider === null || busy) return;
    // The dialog belongs to the person who asked. If they are gone from this page (held, or another person
    // signed in over it), nothing is put on the next person's account: the question ends without a consent.
    if (!ticketHolds(current.ticket) || !mayAct()) {
      waiting.current = null;
      setOpen(false);
      current.settle({ kind: 'consent_required' });
      return;
    }
    setBusy(true);
    setError(null);
    let stored: ConsentOut | undefined;
    try {
      const put = await api.PUT('/v1/ai/consent', { body: { provider, personal_text: personalText }, fetch: current.fetch });
      stored = put.data;
      if (put.response.status === 409) {
        setBusy(false);
        setError(MISMATCH);
        void loadProvider(current);
        return;
      }
      if (!put.response.ok) {
        setBusy(false);
        setError(GRANT_FAILED);
        return;
      }
    } catch {
      if (alive.current) {
        setBusy(false);
        setError(online() ? GRANT_FAILED : OFFLINE_NOTE);
      }
      return;
    }
    // The consent stands: close the dialog and repeat the original call, once, unless the person changed
    // while it was put (the question is theirs, not the next person's).
    waiting.current = null;
    if (alive.current) {
      setBusy(false);
      setOpen(false);
    }
    if (!ticketHolds(current.ticket)) {
      current.settle({ kind: 'consent_required' });
      return;
    }
    // the same person: what shows the consent says it now, over any reading started before the put
    if (stored !== undefined) consentChanged(stored);
    current.settle(await callAi(current.call));
  };

  const dialog = h(ConsentDialog, { open, provider, busy, error, onConsent: (p: boolean) => void grant(p), onLater: later });
  return { run, dialog };
}
