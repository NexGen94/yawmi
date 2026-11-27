import { useEffect, useRef, useState } from 'preact/hooks';

import { isOutcomeUnknown } from '../../api/auth';
import { pairDevice, SessionUnresolved, type SignedInHere, SwitchNotCompleted } from '../../data/session';
import { navigate } from '../../lib/navigate';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import './pair.css';

export default function PairPage() {
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isNetworkError, setIsNetworkError] = useState(false);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      };
    }
  }, []);

  // Pairing over someone's live session asks first, in the page's own dialog, showing who is signed
  // in (security re-review of PR 75, M-A). `answer` settles the pairing's wait.
  const [asking, setAsking] = useState<SignedInHere | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const confirmSwitch = (current: SignedInHere): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setAsking(current);
    });
  const reply = (yes: boolean): void => {
    answer.current?.(yes);
    answer.current = null;
    setAsking(null);
  };

  const submit = async () => {
    if (!code.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    setIsNetworkError(false);

    try {
      const outcome = await pairDevice(code.trim(), { confirmSwitch });
      if (outcome === 'kept') {
        setSubmitting(false);
        return;
      }
      navigate('/');
    } catch (err: unknown) {
      setSubmitting(false);
      if (err instanceof SessionUnresolved || err instanceof SwitchNotCompleted) {
        setError(err.message);
        return;
      }
      const isNet =
        isOutcomeUnknown(err) ||
        err instanceof TypeError ||
        (err as { name?: string })?.name === 'TypeError' ||
        (err as { message?: string })?.message?.includes('Failed to fetch') ||
        (err as { cause?: unknown })?.cause instanceof TypeError;

      if (isNet) {
        setIsNetworkError(true);
        setError('تعذّر الاتصال');
      } else {
        const message = (err as Error)?.message || 'تعذّر الإقران';
        setError(message);
      }
    }
  };

  return (
    <div class="pair-page">
      <h1>الإقران</h1>

      <Card>
        {isOffline && (
          <div class="pair-notice" role="alert">
            يحتاج اتصالاً
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field
            label="كود الإقران"
            value={code}
            onInput={(val) => {
              setCode(val);
              setError(null);
              setIsNetworkError(false);
            }}
            placeholder="مثال: ABCD2345"
            error={!isNetworkError && error ? error : undefined}
            disabled={submitting}
            autoComplete="off"
          />

          {isNetworkError && (
            <div class="pair-error" role="alert">
              <p class="pair-error-text">تعذّر الاتصال</p>
              <Button variant="quiet" onClick={() => void submit()} disabled={isOffline}>
                إعادة المحاولة
              </Button>
            </div>
          )}

          <div class="pair-submit">
            <Button
              type="submit"
              variant="primary"
              disabled={submitting || !code.trim() || isOffline}
            >
              إقران هذا الجهاز
            </Button>
          </div>
        </form>
      </Card>

      <Dialog
        open={asking !== null}
        title="حساب آخر مفتوح على هذا المتصفح"
        onClose={() => reply(false)}
        actions={
          <>
            <Button variant="primary" onClick={() => reply(true)}>
              إنهاء جلسته والإقران
            </Button>
            <Button onClick={() => reply(false)}>إلغاء</Button>
          </>
        }
      >
        <p>
          المفتوح الآن: {asking?.email ? <bdi dir="ltr">{asking.email}</bdi> : 'حساب غير معروف العنوان'}
        </p>
        <p>الإقران ينهي جلسة هذا الحساب على هذا المتصفح ويوقف تذكيراته هنا، وتبقى تسجيلاته التي لم تُرسَل محفوظة له.</p>
      </Dialog>
    </div>
  );
}
