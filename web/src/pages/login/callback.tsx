import { useEffect, useRef, useState } from 'preact/hooks';

import { AuthFlowError, AuthNotConfigured, cancelSwitch, completeSignIn, confirmSwitch, retrySignIn } from '../../auth/client';
import { CALLBACK_PATH, LOGIN_PATH } from '../../auth/paths';
import { loadFresh, navigate } from '../../lib/navigate';
import { BrandMark } from '../../shell/Sidebar';
import { Button } from '../../ui/Button';
import './login.css';

interface Failure {
  message: string;
  retryable: boolean;
}

interface Question {
  currentEmail: string | null;
  incomingEmail: string | null;
}

function failureOf(error: unknown): Failure {
  if (error instanceof AuthNotConfigured) return { message: 'الدخول بحساب غير مُعدّ في هذه النسخة.', retryable: false };
  if (error instanceof AuthFlowError) return { message: error.message, retryable: error.retryable };
  return { message: 'تعذّر الدخول الآن. إعادة المحاولة متاحة.', retryable: true };
}

/** An address as it is written (Latin, left to right), or a dash when unknown. */
function Address({ value }: { value: string | null }) {
  return value ? <bdi dir="ltr">{value}</bdi> : <span>غير معروف</span>;
}

/** /login/callback: the end of the round trip through the email link or the provider. It shows its
 *  progress, then goes to the page the person wanted (a path of this site only). A link this
 *  browser did not start is refused. When someone else is signed in here, it asks before switching,
 *  with both addresses on screen. Otherwise it says what went wrong and offers the way back. */
export default function CallbackPage() {
  const [failure, setFailure] = useState<Failure | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [working, setWorking] = useState(true);
  const started = useRef(false);

  const run = async (attempt: () => Promise<void>): Promise<void> => {
    setWorking(true);
    setFailure(null);
    try {
      await attempt();
    } catch (error) {
      setQuestion(null);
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
    void run(async () => {
      const result = await completeSignIn(href);
      if (result.kind === 'done') {
        navigate(result.next);
        return;
      }
      setQuestion({ currentEmail: result.currentEmail, incomingEmail: result.incomingEmail });
      setWorking(false);
    });
  }, []);

  const switchAccount = (): void =>
    void run(async () => {
      // A new page: nothing of the previous person stays in this tab's memory.
      loadFresh(await confirmSwitch());
    });

  const keepAccount = (): void => {
    setQuestion(null);
    navigate(cancelSwitch());
  };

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
        {question !== null && (
          <div class="login-question" role="group" aria-labelledby="switch-title">
            <h2 id="switch-title" class="login-question-title">
              حساب آخر مفتوح على هذا المتصفح
            </h2>
            <p class="login-lead">
              المفتوح الآن: <Address value={question.currentEmail} />
            </p>
            <p class="login-lead">
              الدخول الجديد: <Address value={question.incomingEmail} />
            </p>
            <p class="login-lead">
              التبديل يُنهي جلسة الحساب المفتوح على هذا المتصفح ويوقف تذكيراته هنا، وتبقى تسجيلاته التي لم تُرسَل محفوظة له.
            </p>
            <div class="login-actions">
              <Button variant="primary" onClick={switchAccount}>
                التبديل إلى الحساب الجديد
              </Button>
              <Button onClick={keepAccount}>البقاء على الحساب المفتوح</Button>
            </div>
          </div>
        )}
        {failure !== null && (
          <>
            <p class="login-error" role="alert">
              {failure.message}
            </p>
            <div class="login-actions">
              {failure.retryable && (
                <Button variant="primary" onClick={() => void run(async () => navigate(await retrySignIn()))}>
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
