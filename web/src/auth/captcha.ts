// The CAPTCHA provider's script (Cloudflare Turnstile), loaded only when this build turns the
// CAPTCHA on and only on the sign-in page: never part of the first load (tests/chunks.test.ts).
// The page imports this module; nothing else does. Without a promise returned from here, the page
// never touches the network for it.

import { captchaConfig } from './config';
import { LOGIN_PATH } from './paths';

/** Explicit rendering: the page draws the widget itself, when and where it needs it
 *  (https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/). */
export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export interface TurnstileOptions {
  sitekey: string;
  language: string;
  theme: 'auto' | 'light' | 'dark';
  callback: (token: string) => void;
  'expired-callback': () => void;
  'timeout-callback': () => void;
  'error-callback': () => void;
}

/** The part of `window.turnstile` the sign-in page uses. */
export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileOptions): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let pending: Promise<TurnstileApi> | null = null;

/** The provider's API, once its script is in. A failure (blocked, offline) is not remembered: the
 *  next call loads again. Refuses when the CAPTCHA is off in this build or the page is not /login. */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (captchaConfig() === null || location.pathname !== LOGIN_PATH) return Promise.reject(new Error('captcha is off here'));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  pending ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = (): void => {
      script.remove();
      pending = null;
      reject(new Error('the CAPTCHA script did not load'));
    };
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.addEventListener('load', () => (window.turnstile ? resolve(window.turnstile) : fail()));
    script.addEventListener('error', fail);
    document.head.append(script);
  });
  return pending;
}
