import { Component, type ComponentChildren } from 'preact';

import { LOGIN_PATH } from '../auth/paths';

/** One designed error state: what happened in a sentence, and one clear action. Arabic only, no blame,
 *  no urgency, never the technical message. The action is a link or a button, whichever the page needs. */
export function ErrorState(props: { title: string; text: string; children: ComponentChildren }) {
  return (
    <div class="load-failed error-state">
      <h1>{props.title}</h1>
      <p class="not-found-text">{props.text}</p>
      <p class="not-found-text">{props.children}</p>
    </div>
  );
}

function RetryButton({ onRetry }: { onRetry?: () => void }) {
  return (
    <button type="button" class="retry-button" onClick={() => (onRetry ? onRetry() : window.location.reload())}>
      إعادة المحاولة
    </button>
  );
}

/** The path of this site has no page. */
export function NotFoundState() {
  return (
    <ErrorState title="الصفحة غير موجودة" text="قد يكون الرابط قديماً أو غير مكتمل.">
      <a class="not-found-link" href="/">
        العودة إلى الرئيسية
      </a>
    </ErrorState>
  );
}

/** A page file could not be fetched: no connection, or a new version replaced it. */
export function LoadFailedState({ onRetry }: { onRetry?: () => void }) {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  return (
    <ErrorState
      title={offline ? 'لا اتصال بالشبكة' : 'تعذّر التحميل'}
      text={offline ? 'تحتاج هذه الصفحة إلى اتصال لتُحمَّل. ما سُجّل على هذا الجهاز محفوظ.' : 'لم تصل الصفحة كاملة. إعادة المحاولة تحمّلها من جديد.'}
    >
      <RetryButton onRetry={onRetry} />
    </ErrorState>
  );
}

/** The server could not finish the request (5xx), or a page failed while it was drawn. */
export function ServerErrorState({ onRetry }: { onRetry?: () => void }) {
  return (
    <ErrorState title="تعذّر إكمال الطلب" text="حدث عطل من جهة الخدمة، والبيانات محفوظة كما هي. المحاولة بعد قليل تنفع غالباً.">
      <RetryButton onRetry={onRetry} />
    </ErrorState>
  );
}

/** The session ended (it expired, or it was ended elsewhere): signing in again continues. */
export function SessionEndedState() {
  return (
    <ErrorState title="انتهت الجلسة" text="لحماية الحساب تنتهي الجلسة بعد مدة. ما سُجّل ولم يُرسل بعد يبقى على هذا الجهاز.">
      <a class="not-found-link" href={LOGIN_PATH}>
        الدخول من جديد
      </a>
    </ErrorState>
  );
}

/** A new identity tried to sign in while sign-up is closed (the callback page shows the same sentence). */
export function SignupClosedState() {
  return (
    <ErrorState title="التسجيل بحسابات جديدة غير مفتوح الآن" text="الحسابات القائمة تدخل كما هي. وسيُعلَن حين يُفتح التسجيل.">
      <a class="not-found-link" href={LOGIN_PATH}>
        العودة إلى الدخول
      </a>
    </ErrorState>
  );
}

/** Wraps the pages: a page that throws while drawing shows the server-error state, never a blank
 *  screen and never the technical message. The retry loads the app again. */
export class ErrorBoundaryFrame extends Component<{ children?: ComponentChildren }, { failed: boolean }> {
  state = { failed: false };

  componentDidCatch(): void {
    this.setState({ failed: true });
  }

  render() {
    return this.state.failed ? <ServerErrorState /> : this.props.children;
  }
}
