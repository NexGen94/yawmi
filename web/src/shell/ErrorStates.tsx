import { Component, type ComponentChildren } from 'preact';
import { useLocation } from 'preact-iso';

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

/** Wraps the pages: a page that throws while drawing shows the server-error state, never a blank
 *  screen and never the technical message. The retry loads the app again. The failure belongs to the
 *  page it happened on: going to another page (the sidebar stays live) draws that page again. */
class PageBoundary extends Component<{ path: string; children?: ComponentChildren }, { failed: boolean; path: string }> {
  state = { failed: false, path: this.props.path };

  static getDerivedStateFromProps(props: { path: string }, state: { failed: boolean; path: string }) {
    return props.path === state.path ? null : { failed: false, path: props.path };
  }

  componentDidCatch(): void {
    this.setState({ failed: true });
  }

  render() {
    return this.state.failed ? <ServerErrorState /> : this.props.children;
  }
}

export function ErrorBoundaryFrame({ children }: { children?: ComponentChildren }) {
  const { path } = useLocation();
  return <PageBoundary path={path}>{children}</PageBoundary>;
}
