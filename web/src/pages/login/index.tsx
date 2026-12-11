import { useEffect, useRef, useState } from 'preact/hooks';

import { AuthFlowError, AuthNotConfigured, SENT_IF_ACCOUNT, signInWithEmail, signInWithProvider } from '../../auth/client';
import { authConfig, captchaConfig, enabledProviders, PROVIDER_NAMES, type Provider } from '../../auth/config';
import { PAIR_PATH, PRIVACY_PATH, TERMS_PATH } from '../../auth/paths';
import { BrandMark } from '../../shell/Sidebar';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { Captcha, type CaptchaControl } from './Captcha';
import './login.css';

/** x@y.z: no space, no second @, and a dot inside the part after it. Past the first character after
 *  @ there is no dot until the separating one, so that dot has one way to match and a bad ending
 *  costs no retries. */
export const EMAIL = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;
const INCOMPLETE = 'عنوان بريد غير مكتمل، مثل name@example.com.';
const NOT_CONFIGURED = 'الدخول بحساب غير مُعدّ في هذه النسخة. الإقران بكود متاح.';
/** What is true (security review of PR 75, S4): the sign-in is run by an authentication service,
 *  which receives the address to send the link; a provider, when one is chosen, takes part too. */
export const PRIVACY = 'يتولّى الدخولَ مزوّدُ مصادقة (Supabase)، ويصله البريد لإرسال رابط الدخول. ولا يُستخدم البريد في يومي لغير الدخول.';
/** Added when providers are offered: the chosen one sees the sign-in too. */
export const PRIVACY_PROVIDERS = 'والدخول عبر Google أو Apple أو Microsoft يمرّ بالمزوّد المختار أيضاً.';
/** Added when the CAPTCHA is on: its provider sees the page and the browser too. */
export const PRIVACY_CAPTCHA = 'ويمرّ الإرسال بتحقق آلي من Cloudflare (Turnstile)، فيصله من المتصفح ما يلزم للتمييز بين الأشخاص والبرامج الآلية.';

function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const on = (): void => setOnline(true);
    const off = (): void => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function messageOf(error: unknown): string {
  if (error instanceof AuthNotConfigured) return NOT_CONFIGURED;
  if (error instanceof AuthFlowError) return error.message;
  return 'تعذّر الاتصال';
}

/** The sign-in page: one card with the name, the email field, its action, the providers this build
 *  offers (none by default) and the privacy line; pairing by code stays one link away. */
export default function LoginPage() {
  const configured = authConfig() !== null;
  const providers = enabledProviders();
  const captcha = captchaConfig();
  const next = new URLSearchParams(location.search).get('next') ?? undefined;
  const online = useOnline();
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState<'email' | Provider | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  // The CAPTCHA token is single use: kept here until a send takes it, then the widget is reset.
  const [token, setToken] = useState<string | null>(null);
  const widget = useRef<CaptchaControl | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (attempt > 0 && invalid) form.current?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
  }, [attempt]);

  const sendLink = async (): Promise<void> => {
    if (busy !== null || (captcha !== null && token === null)) return;
    const address = email.trim();
    setError(null);
    setSentTo(null);
    if (!EMAIL.test(address)) {
      // The field takes the focus after the error is drawn (see the effect below), so the error is
      // already its description; the live region says it as well, also when the focus was there.
      setInvalid(true);
      setAttempt((n) => n + 1);
      return;
    }
    setInvalid(false);
    setBusy('email');
    try {
      await signInWithEmail(address, next, captcha === null ? undefined : (token ?? undefined));
      setSentTo(address);
    } catch (err) {
      // An address with no account gets the very notice of a sent link: nothing tells them apart.
      if (err instanceof AuthFlowError && err.message === SENT_IF_ACCOUNT) setSentTo(address);
      else setError(messageOf(err));
    } finally {
      // Sent or refused, the token is spent: a fresh challenge for the next send.
      if (captcha !== null) widget.current?.reset();
      setBusy(null);
    }
  };

  const viaProvider = async (provider: Provider): Promise<void> => {
    if (busy !== null) return;
    setError(null);
    setBusy(provider);
    try {
      await signInWithProvider(provider, next);
      // The browser is leaving for the provider; the buttons stay disabled until it has.
    } catch (err) {
      setError(messageOf(err));
      setBusy(null);
    }
  };

  return (
    <div class="login-page">
      <section class="card login-card" aria-labelledby="login-title">
        <p class="login-brand">
          <BrandMark />
          <span class="login-wordmark">يومي</span>
        </p>
        <h1 id="login-title">الدخول</h1>

        {!configured ? (
          <p class="login-notice" role="status">
            {NOT_CONFIGURED}
          </p>
        ) : (
          <>
            <p class="login-lead">رابط دخول لمرة واحدة يصل إلى البريد، بلا كلمة مرور.</p>
            {!online && (
              <p class="login-notice" role="status">
                يحتاج اتصالاً
              </p>
            )}
            {/* POST and no field name: should the script ever fail, the address goes nowhere,
                and above all never into a URL. */}
            <form
              ref={form}
              method="post"
              class="login-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void sendLink();
              }}
            >
              <Field
                label="البريد الإلكتروني"
                type="email"
                value={email}
                onInput={(value) => {
                  setEmail(value);
                  setInvalid(false);
                }}
                autoComplete="email"
                placeholder="name@example.com"
                maxLength={254}
                required
                disabled={busy !== null}
                error={invalid ? INCOMPLETE : undefined}
              />
              {captcha !== null && <Captcha siteKey={captcha.siteKey} online={online} onToken={setToken} control={widget} />}
              <Button
                type="submit"
                variant="primary"
                class="login-submit"
                disabled={busy !== null || !online || (captcha !== null && token === null)}
              >
                {busy === 'email' ? 'جارٍ الإرسال…' : 'إرسال رابط الدخول'}
              </Button>
            </form>

            {providers.length > 0 && (
              <div class="login-providers">
                <p class="login-or">أو</p>
                {providers.map((provider) => (
                  <Button
                    key={provider}
                    class="login-provider"
                    disabled={busy !== null || !online}
                    onClick={() => void viaProvider(provider)}
                  >
                    {`الدخول عبر ${PROVIDER_NAMES[provider]}`}
                  </Button>
                ))}
              </div>
            )}
          </>
        )}

        <div class="login-live" aria-live="polite" aria-atomic="true">
          {invalid && <span class="visually-hidden" key={attempt}>{INCOMPLETE}</span>}
          {sentTo !== null && (
            <p class="login-sent">
              {SENT_IF_ACCOUNT} إلى <bdi dir="ltr">{sentTo}</bdi>. فتح الرابط من البريد يُكمل الدخول.
            </p>
          )}
        </div>
        {error !== null && (
          <p class="login-error" role="alert">
            {error}
          </p>
        )}

        <p class="login-privacy">
          {[PRIVACY, providers.length > 0 ? PRIVACY_PROVIDERS : '', captcha !== null ? PRIVACY_CAPTCHA : ''].filter(Boolean).join(' ')}
        </p>
      </section>

      <p class="login-alt">
        <a href={PAIR_PATH}>إقران بكود من جهاز آخر</a>
      </p>
      <p class="login-alt login-legal">
        <a href={PRIVACY_PATH}>سياسة الخصوصية</a>
        <a href={TERMS_PATH}>شروط الاستخدام</a>
        <span>(مسودة)</span>
      </p>
    </div>
  );
}
