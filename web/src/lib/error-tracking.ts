// C-48: uncaught errors to Sentry, off unless the build had VITE_ERROR_DSN. Only `error-queue.ts`
// imports this module, on the first error, and main.tsx installs that queue only behind the
// build-time value: a build without it carries no Sentry code at all. This module's chunk is the one
// that scripts/check-budget.mjs leaves out of the first load (D-151).
//
// On, the SDK runs with the integrations that catch errors and nothing that records what a person
// does or types: no breadcrumbs, no request data, no tracing, no replay. `scrub` is the last guard:
// it drops the request, the user, breadcrumbs, extras and tags, every exception message and the
// URL's query and fragment, and blanks every e-mail address left anywhere in the event.
import { captureException, dedupeIntegration, globalHandlersIntegration, init, linkedErrorsIntegration } from '@sentry/browser';
import type { ErrorEvent } from '@sentry/browser';

const DROPPED = ['request', 'user', 'breadcrumbs', 'extra', 'tags', 'message', 'logentry'] as const;
const EMAIL = /[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+/g;
const EMAIL_MASK = '[email]';

function blankEmails(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(EMAIL, EMAIL_MASK);
  if (Array.isArray(value)) return value.map(blankEmails);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, blankEmails(item)]));
  }
  return value;
}

/** A frame's file without its query or fragment (a page URL can carry a sign-in code or a token). */
function bareUrl(url: string): string {
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

/** The event without anything a person typed or that names them; never throws. */
export function scrub(event: ErrorEvent): ErrorEvent {
  const copy = { ...event } as Record<string, unknown>;
  for (const key of DROPPED) delete copy[key];
  const exception = copy.exception as ErrorEvent['exception'];
  for (const value of exception?.values ?? []) {
    delete value.value;
    for (const frame of value.stacktrace?.frames ?? []) {
      delete frame.vars;
      if (frame.filename) frame.filename = bareUrl(frame.filename);
      if (frame.abs_path) frame.abs_path = bareUrl(frame.abs_path);
    }
  }
  return blankEmails(copy) as ErrorEvent;
}

/** Starts the SDK with `dsn`; whether it started (an empty DSN starts nothing). */
export function startErrorTracking(dsn: string): boolean {
  const value = dsn.trim();
  if (value === '') return false;
  init({
    dsn: value,
    // @sentry/browser 11 has no `sendDefaultPii`: this is its narrowest data collection.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
    },
    defaultIntegrations: false,
    integrations: [globalHandlersIntegration(), linkedErrorsIntegration(), dedupeIntegration()],
    maxBreadcrumbs: 0,
    beforeSend: scrub,
  });
  return true;
}

/** Reports an error caught before the SDK started (error-queue.ts); never throws. */
export function report(error: unknown): void {
  try {
    captureException(error);
  } catch {
    // reporting must never break the page
  }
}
