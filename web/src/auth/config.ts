// The sign-in settings of this build, from build-time variables (never a secret):
// - VITE_SUPABASE_URL: the Supabase project URL (or a same-origin path that proxies it);
// - VITE_SUPABASE_PUBLISHABLE_KEY: the project's publishable key, made to be shipped to browsers;
// - VITE_AUTH_PROVIDERS: the sign-in providers to offer besides the email link, comma separated,
//   among `google`, `apple` and `azure` (Microsoft). Empty by default: email only.
// - VITE_AUTH_CAPTCHA and VITE_AUTH_CAPTCHA_SITE_KEY: the CAPTCHA of the email link, off unless both
//   are set: the provider (`turnstile`) and its public site key. The secret key never comes here: it
//   lives in the Supabase dashboard alone.
// - VITE_SIGNUP_OPEN: `true` lets the email link create an identity at the provider (sign-up open,
//   W21). Anything else, and the default, is closed: the link goes to existing identities only, to
//   match the API's YAWMI_SIGNUP_OPEN (false by default).
// Without the URL or the key, sign-in with an account is off and the pairing code still works.
// Read when asked, not at import, so a test can change them.

export type Provider = 'google' | 'apple' | 'azure';

/** The order the buttons are drawn in, whatever the order of the variable. */
const PROVIDERS: readonly Provider[] = ['google', 'apple', 'azure'];

/** Each provider's name on its button: a brand name, so it stays in Latin script. */
export const PROVIDER_NAMES: Record<Provider, string> = { google: 'Google', apple: 'Apple', azure: 'Microsoft' };

export interface AuthConfig {
  /** The Auth API base: `<project URL>/auth/v1`, absolute. */
  authUrl: string;
  publishableKey: string;
}

const env = (name: string): string => {
  const value = (import.meta.env as Record<string, unknown>)[name];
  return typeof value === 'string' ? value.trim() : '';
};

/** The settings, or null when sign-in with an account is not set up in this build. */
export function authConfig(): AuthConfig | null {
  const url = env('VITE_SUPABASE_URL');
  const key = env('VITE_SUPABASE_PUBLISHABLE_KEY');
  if (url === '' || key === '') return null;
  // A secret key in a browser bundle would be a leak: refuse to use one.
  if (key.startsWith('sb_secret_')) return null;
  let base: URL;
  try {
    base = new URL(url, typeof location !== 'undefined' ? location.origin : undefined);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
  let end = base.href.length;
  while (end > 0 && base.href[end - 1] === '/') end -= 1;
  return { authUrl: `${base.href.slice(0, end)}/auth/v1`, publishableKey: key };
}

/** The providers to offer: those of VITE_AUTH_PROVIDERS that this app knows, once each, in a fixed
 *  order. None when sign-in is not set up. */
export function enabledProviders(): Provider[] {
  if (authConfig() === null) return [];
  const listed = new Set(
    env('VITE_AUTH_PROVIDERS')
      .split(',')
      .map((p) => p.trim().toLowerCase()),
  );
  return PROVIDERS.filter((p) => listed.has(p));
}

/** Whether this build opens sign-up: only the exact value `true` does, so a typo stays closed. */
export function signupOpen(): boolean {
  return env('VITE_SIGNUP_OPEN') === 'true';
}

/** The CAPTCHA providers this build can show. */
export type CaptchaProvider = 'turnstile';

export interface CaptchaConfig {
  provider: CaptchaProvider;
  /** The public site key of the widget (not the secret key). */
  siteKey: string;
}

/** The CAPTCHA of this build, or null: off unless both variables are set and the provider is known. */
export function captchaConfig(): CaptchaConfig | null {
  const provider = env('VITE_AUTH_CAPTCHA');
  const siteKey = env('VITE_AUTH_CAPTCHA_SITE_KEY');
  if (provider !== 'turnstile' || siteKey === '') return null;
  return { provider, siteKey };
}
