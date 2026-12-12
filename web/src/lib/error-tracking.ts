// C-48: uncaught errors to Sentry, off unless the build had VITE_ERROR_DSN. main.tsx imports this
// module only behind that build-time value, so a build without it carries no Sentry code at all
// (and no chunk the first load or the service worker would fetch).
//
// On, the SDK runs with the integrations that catch errors and nothing that records what a person
// does or types: no breadcrumbs, no request data, no tracing, no replay. `scrub` is the last guard:
// it drops the request, the user, breadcrumbs, extras and tags, every exception message and the
// URL's query and fragment, and blanks every e-mail address left anywhere in the event.
import { dedupeIntegration, globalHandlersIntegration, init, linkedErrorsIntegration } from '@sentry/browser';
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
    sendDefaultPii: false,
    defaultIntegrations: false,
    integrations: [globalHandlersIntegration(), linkedErrorsIntegration(), dedupeIntegration()],
    maxBreadcrumbs: 0,
    beforeSend: scrub,
  });
  return true;
}
