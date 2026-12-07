// The pages that work without a session, and where a sign-in may return to. Part of the first
// load (the shell and the guard read it), so it imports nothing.

export const LOGIN_PATH = '/login';
export const CALLBACK_PATH = '/login/callback';
export const PAIR_PATH = '/pair';
/** The public documents (W15) and the page a deleted account lands on: no session needed. */
export const PRIVACY_PATH = '/privacy';
export const TERMS_PATH = '/terms';
export const DELETED_PATH = '/account-deleted';

/** Pages shown without a session: no navigation, no header, no guard. */
export function isSignedOutPath(path: string): boolean {
  return (
    path === PAIR_PATH ||
    path === LOGIN_PATH ||
    path === CALLBACK_PATH ||
    path === PRIVACY_PATH ||
    path === TERMS_PATH ||
    path === DELETED_PATH
  );
}

/** A single `/` then a character that is neither `/` nor `\`, or `/` alone: never `//host`. */
const ONE_SLASH = /^\/(?:$|[^/\\])/;

/**
 * The page a sign-in may go back to: a path of this site and nothing else. The input must start
 * with one `/` followed by anything but a slash or a backslash; it is then normalised by the URL
 * parser (dot segments, `%2e`), and the normalised path must again start with one `/` and stay on
 * this origin (`/.//evil.com` normalises to `//evil.com` and is refused). A full URL, `//host`,
 * `/\host`, a scheme, a control character, or a page of the sign-in itself all become `/`. The
 * result is what is navigated to.
 */
export function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || raw === '' || raw.length > 2048) return '/';
  if (!ONE_SLASH.test(raw) || raw.includes('\\')) return '/';
  // Control characters (a tab or a newline inside `/\t/host`) are dropped by URL parsers.
  if (/[\u0000-\u001f\u007f]/.test(raw)) return '/';
  const origin = 'https://yawmi.invalid';
  let url: URL;
  try {
    url = new URL(raw, origin);
  } catch {
    return '/';
  }
  const path = url.pathname + url.search;
  if (url.origin !== origin || !ONE_SLASH.test(path) || path.includes('\\')) return '/';
  if (isSignedOutPath(url.pathname)) return '/';
  // Checked once more as a URL of its own: what is navigated to must resolve to this origin too.
  try {
    if (new URL(path, origin).origin !== origin) return '/';
  } catch {
    return '/';
  }
  return path;
}

/** The sign-in page, asked to come back to `next` afterwards. */
export function loginPath(next?: string): string {
  const back = safeNext(next);
  return back === '/' ? LOGIN_PATH : `${LOGIN_PATH}?next=${encodeURIComponent(back)}`;
}
