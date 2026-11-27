import { useEffect, useRef, useState } from 'preact/hooks';

import { AuthFlowError, AuthNotConfigured, signInWithEmail, signInWithProvider } from '../../auth/client';
import { authConfig, enabledProviders, PROVIDER_NAMES, type Provider } from '../../auth/config';
import { PAIR_PATH } from '../../auth/paths';
import { BrandMark } from '../../shell/Sidebar';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import './login.css';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INCOMPLETE = 'عنوان بريد غير مكتمل، مثل name@example.com.';
const NOT_CONFIGURED = 'الدخول بحساب غير مُعدّ في هذه النسخة. الإقران بكود متاح.';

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
  const next = new URLSearchParams(location.search).get('next') ?? undefined;
  const online = useOnline();
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState<'email' | Provider | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const sendLink = async (): Promise<void> => {
    if (busy !== null) return;
    const address = email.trim();
    setError(null);
    setSentTo(null);
    if (!EMAIL.test(address)) {
      setInvalid(true);
      form.current?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
      return;
    }
    setInvalid(false);
    setBusy('email');
    try {
      await signInWithEmail(address, next);
      setSentTo(address);
    } catch (err) {
      setError(messageOf(err));
    } finally {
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
              <Button type="submit" variant="primary" class="login-submit" disabled={busy !== null || !online}>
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

        <div class="login-live" aria-live="polite">
          {sentTo !== null && (
            <p class="login-sent">
              أُرسل رابط الدخول إلى <bdi dir="ltr">{sentTo}</bdi>. فتح الرابط من البريد يُكمل الدخول.
            </p>
          )}
        </div>
        {error !== null && (
          <p class="login-error" role="alert">
            {error}
          </p>
        )}

        <p class="login-privacy">يُستخدم البريد للدخول فقط، ولا يُشارك مع أي جهة.</p>
      </section>

      <p class="login-alt">
        <a href={PAIR_PATH}>إقران بكود من جهاز آخر</a>
      </p>
    </div>
  );
}
