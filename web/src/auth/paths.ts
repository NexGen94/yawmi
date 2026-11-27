// The pages that work without a session, and where a sign-in may return to. Part of the first
// load (the shell and the guard read it), so it imports nothing.

export const LOGIN_PATH = '/login';
export const CALLBACK_PATH = '/login/callback';
export const PAIR_PATH = '/pair';

/** Pages shown without a session: no navigation, no header, no guard. */
export function isSignedOutPath(path: string): boolean {
  return path === PAIR_PATH || path === LOGIN_PATH || path === CALLBACK_PATH;
}

/**
 * The page a sign-in may go back to: a path of this site and nothing else. A full URL, a
 * protocol-relative `//host`, a backslash trick (`/\host`, which browsers read as `//host`), a
 * scheme, or a page of the sign-in itself all become `/`.
 */
export function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || raw === '' || raw.length > 2048) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  // Control characters (a tab or a newline inside `/\t/host`) are dropped by URL parsers.
  if (/[\u0000-\u001f\u007f]/.test(raw)) return '/';
  let url: URL;
  try {
    url = new URL(raw, 'https://yawmi.invalid');
  } catch {
    return '/';
  }
  if (url.origin !== 'https://yawmi.invalid') return '/';
  if (isSignedOutPath(url.pathname)) return '/';
  return url.pathname + url.search + url.hash;
}

/** The sign-in page, asked to come back to `next` afterwards. */
export function loginPath(next?: string): string {
  const back = safeNext(next);
  return back === '/' ? LOGIN_PATH : `${LOGIN_PATH}?next=${encodeURIComponent(back)}`;
}
