import { useEffect, useRef, useState } from 'preact/hooks';

import { AuthFlowError, AuthNotConfigured, completeSignIn, retrySignIn } from '../../auth/client';
import { CALLBACK_PATH, LOGIN_PATH } from '../../auth/paths';
import { navigate } from '../../lib/navigate';
import { BrandMark } from '../../shell/Sidebar';
import { Button } from '../../ui/Button';
import './login.css';

interface Failure {
  message: string;
  retryable: boolean;
}

function failureOf(error: unknown): Failure {
  if (error instanceof AuthNotConfigured) return { message: 'الدخول بحساب غير مُعدّ في هذه النسخة.', retryable: false };
  if (error instanceof AuthFlowError) return { message: error.message, retryable: error.retryable };
  return { message: 'تعذّر الدخول الآن. إعادة المحاولة متاحة.', retryable: true };
}

/** /login/callback: the end of the round trip through the email link or the provider. It shows its
 *  progress, then goes to the page the person wanted (a path of this site only), or says what went
 *  wrong and offers the way back. */
export default function CallbackPage() {
  const [failure, setFailure] = useState<Failure | null>(null);
  const [working, setWorking] = useState(true);
  const started = useRef(false);

  const finish = async (attempt: () => Promise<string>): Promise<void> => {
    setWorking(true);
    setFailure(null);
    try {
      const next = await attempt();
      navigate(next);
    } catch (error) {
      setFailure(failureOf(error));
      setWorking(false);
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const href = location.href;
    // The one-time code leaves the address bar and the history at once.
    history.replaceState(history.state, '', CALLBACK_PATH);
    void finish(() => completeSignIn(href));
  }, []);

  return (
    <div class="login-page">
      <section class="card login-card" aria-labelledby="callback-title" aria-busy={working ? 'true' : 'false'}>
        <p class="login-brand">
          <BrandMark />
          <span class="login-wordmark">يومي</span>
        </p>
        <h1 id="callback-title">الدخول</h1>
        <p class="login-lead" role="status">
          {working ? 'جارٍ إكمال الدخول…' : ''}
        </p>
        {failure !== null && (
          <>
            <p class="login-error" role="alert">
              {failure.message}
            </p>
            <div class="login-actions">
              {failure.retryable && (
                <Button variant="primary" onClick={() => void finish(retrySignIn)}>
                  إعادة المحاولة
                </Button>
              )}
              <a href={LOGIN_PATH}>العودة إلى الدخول</a>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
