import { useEffect, useRef, useState } from 'preact/hooks';

import { loadTurnstile, type TurnstileApi } from '../../auth/captcha';
import { useTheme } from '../../settings/theme-choice';
import { Button } from '../../ui/Button';

/** What the page may ask of the widget: a fresh challenge (its token is single use). */
export interface CaptchaControl {
  reset(): void;
}

interface Props {
  siteKey: string;
  online: boolean;
  /** The token the person earned, or null when there is none (expired, reset, not yet solved). */
  onToken(token: string | null): void;
  control: { current: CaptchaControl | null };
}

const LOADING = 'جارٍ تحميل التحقق…';
const FAILED = 'تعذّر تحميل التحقق. قد يكون محجوباً في هذا المتصفح أو في الشبكة، وإرسال الرابط يحتاج إليه.';

/** The CAPTCHA of the email field: the provider's script is loaded here, never at the first load, and
 *  nothing is requested while offline. Every state is said in words (status or alert). */
export function Captcha({ siteKey, online, onToken, control }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [tries, setTries] = useState(0);
  const [theme] = useTheme();

  useEffect(() => {
    if (!online) return undefined;
    let gone = false;
    let api: TurnstileApi | null = null;
    let id: string | null = null;
    setState('loading');
    onToken(null);
    const fresh = (): void => {
      onToken(null);
      if (api !== null && id !== null) api.reset(id);
    };
    loadTurnstile()
      .then((turnstile) => {
        if (gone || box.current === null) return;
        api = turnstile;
        id = turnstile.render(box.current, {
          sitekey: siteKey,
          language: 'ar',
          theme: theme === 'system' ? 'auto' : theme,
          // The provider retries after an error by itself: a token then means the widget works.
          callback: (token) => {
            setState('ready');
            onToken(token);
          },
          'expired-callback': fresh,
          'timeout-callback': fresh,
          'error-callback': () => {
            onToken(null);
            setState('failed');
          },
        });
        control.current = { reset: fresh };
        setState('ready');
      })
      .catch(() => {
        if (!gone) setState('failed');
      });
    return () => {
      gone = true;
      control.current = null;
      if (api !== null && id !== null) api.remove(id);
    };
  }, [siteKey, online, theme, tries]);

  return (
    <div class="login-captcha">
      <div ref={box} class="login-captcha-box" />
      {online && state === 'loading' && (
        <p class="login-notice" role="status">
          {LOADING}
        </p>
      )}
      {online && state === 'failed' && (
        <div class="login-captcha-failed" role="alert">
          <p class="login-error">{FAILED}</p>
          <Button onClick={() => setTries((n) => n + 1)}>إعادة المحاولة</Button>
        </div>
      )}
    </div>
  );
}
