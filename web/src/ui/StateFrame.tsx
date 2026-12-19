import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { getTimeZone } from '../lib/calendar';
import { getDigits } from '../lib/format';
import { Badge } from './Badge';
import { Button } from './Button';
import { Icon, type IconShape } from './Icon';
import { cloud, inbox, refresh } from './icons';
import { Skeleton } from './Skeleton';

export interface StateFrameProps {
  /** loading, ready, error, or offline (no connection). */
  state: 'loading' | 'ready' | 'error' | 'offline';
  /** The data loaded but holds nothing: show `emptyText` and `emptyAction` instead of children. */
  empty?: boolean;
  /** One sentence that says what is missing («لا عادات بعد.»). */
  emptyText: string;
  /** The line icon of the empty state, as its shape (`import { tasks } from './icons'`); default `inbox`. */
  icon?: IconShape;
  /** A short bold title above `emptyText` («أنجزت كل مهام اليوم»). Without it `emptyText` is the only line. */
  emptyTitle?: string;
  /** The action that fills the page («عادة جديدة»). */
  emptyAction?: ComponentChildren;
  /** The frame is the page's own (not inside a card, a dialog or a menu): the empty words are then a card across the
   *  content, as V3-00 draws them (`<section class="card"><div class="empty">`), so the page keeps its width (D-159). */
  emptyCard?: boolean;
  /** With `offline`: the children are the last saved copy, shown with a badge. Without it,
   *  offline means there is no copy yet. With `error`: the children are the saved copy, kept under a
   *  dated banner with a retry (finding A1-34); without it, error means there is no copy. */
  stale?: boolean;
  /** What failed, when a page says it in its own words («تعذّر تحديث المهام الآن»); default «تعذّر التحديث». */
  failedText?: string;
  /** When the saved copy was taken (an ISO time). With a cached `error` the banner says «آخر نسخة HH:MM». */
  cachedAt?: string;
  onRetry(): void;
  children: ComponentChildren;
  /** Placeholders with the size of the page's content (default: three lines). */
  skeleton?: ComponentChildren;
  /** The words of the badge on a saved copy, for a page whose copy is not a saved reply of the
   *  server (default «نسخة محفوظة · بلا اتصال»). */
  staleLabel?: string;
}

const TEXT = {
  loading: 'جارٍ التحميل',
  error: 'تعذّر التحميل',
  errorNote: 'لم يستجب الخادم. لم يتغيّر شيء مما هو محفوظ.',
  refreshFailed: 'تعذّر التحديث',
  lastCopy: 'آخر نسخة',
  lastCopyUndated: 'آخر نسخة محفوظة',
  retry: 'إعادة المحاولة',
  stale: 'نسخة محفوظة · بلا اتصال',
  noCopy: 'لا نسخة محفوظة بعد',
};

function DefaultSkeleton() {
  return (
    <>
      <Skeleton blockSize="var(--fs-num)" inlineSize="40%" />
      <Skeleton inlineSize="90%" />
      <Skeleton inlineSize="70%" />
    </>
  );
}

/** «14:05»: the time of day in the person's zone, 24 hours, in the digits they chose. */
function clock(iso: string): { text: string; iso: string } | undefined {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return undefined;
  const text = new Intl.DateTimeFormat(`ar-SA-u-ca-gregory-nu-${getDigits()}`, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: getTimeZone(),
  }).format(at);
  return { text, iso: at.toISOString() };
}

// Focus after «إعادة المحاولة»: while the request runs the button stays where it is (a page that keeps a copy keeps the
// banner, so does the frame in `error` with `stale`). When the answer replaces what the button was in, the focus must
// not fall to <body>: it goes to the heading of the content that came, or, if it failed again, to the new retry button.
function useRetryFocus(state: StateFrameProps['state'], stale: boolean | undefined, retryNow: () => void) {
  const frame = useRef<HTMLDivElement>(null);
  const retried = useRef<{ from: StateFrameProps['state']; loaded: boolean } | null>(null);
  const onRetry = (): void => {
    retried.current = { from: state, loaded: false };
    retryNow();
  };
  useLayoutEffect(() => {
    const asked = retried.current;
    const root = frame.current;
    if (!asked || !root) return;
    if (state === 'loading') {
      asked.loaded = true;
      return;
    }
    if (state === asked.from && !asked.loaded) return; // still the answer the button was in: the request is out
    retried.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return; // the focus is still on a control: the retry button, or somewhere the person went
    const target =
      state === 'error' || (state === 'offline' && !stale)
        ? root.querySelector<HTMLElement>('.state-banner button, .state-message button')
        : (root.querySelector<HTMLElement>('[data-state-focus], h1, h2, h3, h4') ?? root);
    if (!target) return;
    if (!target.hasAttribute('tabindex') && !(target instanceof HTMLButtonElement)) target.setAttribute('tabindex', '-1');
    target.focus();
  });
  return { frame, onRetry };
}

/** The words of an empty page: an icon, a title, a line, and the action that fills it. */
function EmptyBlock({ card, icon, title, text, action }: { card?: boolean; icon?: IconShape; title?: string; text?: string; action?: ComponentChildren }) {
  return (
    <div class={card ? 'state-message state-empty card' : 'state-message state-empty'}>
      <span class="state-icon" aria-hidden="true">
        <Icon icon={icon ?? inbox} size={24} />
      </span>
      {title && <p class="state-title">{title}</p>}
      {text && <p class="state-text">{text}</p>}
      {action && <div class="state-action">{action}</div>}
    </div>
  );
}

/** The four states every page draws (design section 4). The outer element stays the same in
 *  every state, so moving from loading to ready changes only what is inside it. */
export function StateFrame(props: StateFrameProps) {
  const { state, empty, emptyText, emptyAction, emptyCard, stale, onRetry: retryNow, children, skeleton, staleLabel, icon, emptyTitle, cachedAt, failedText } = props;
  const { frame, onRetry } = useRetryFocus(state, stale, retryNow);

  const emptyBlock = <EmptyBlock card={emptyCard} icon={icon} title={emptyTitle} text={emptyText} action={emptyAction} />;

  let body: ComponentChildren;
  switch (state) {
    case 'loading':
      body = (
        <>
          <span class="visually-hidden" role="status">
            {TEXT.loading}
          </span>
          {skeleton ?? <DefaultSkeleton />}
        </>
      );
      break;
    case 'error': {
      if (stale) {
        // A saved copy exists: it stays, and the banner says when it is from (A1-34).
        const taken = cachedAt ? clock(cachedAt) : undefined;
        body = (
          <>
            <div class="state-banner" role="alert">
              <Icon icon={cloud} size={20} />
              <p class="state-banner-text">
                {failedText ?? TEXT.refreshFailed} · {taken ? TEXT.lastCopy : TEXT.lastCopyUndated}
                {taken && (
                  <>
                    {' '}
                    <bdi>
                      <time dateTime={taken.iso}>{taken.text}</time>
                    </bdi>
                  </>
                )}
              </p>
              <Button onClick={onRetry}>{TEXT.retry}</Button>
            </div>
            {empty ? emptyBlock : children}
          </>
        );
        break;
      }
      body = (
        <div class="state-message state-error" role="alert">
          <span class="state-icon" aria-hidden="true">
            <Icon icon={cloud} size={24} />
          </span>
          <p class="state-title">{TEXT.error}</p>
          <p class="state-text">{TEXT.errorNote}</p>
          <Button variant="primary" onClick={onRetry}>
            <Icon icon={refresh} size={16} />
            {TEXT.retry}
          </Button>
        </div>
      );
      break;
    }
    case 'offline':
      body = stale ? (
        <>
          <div class="state-stale">
            <Badge>{staleLabel ?? TEXT.stale}</Badge>
          </div>
          {empty ? emptyBlock : children}
        </>
      ) : (
        <div class="state-message state-offline">
          <p class="state-text">{TEXT.noCopy}</p>
          {/* not a dead end: the connection may be back before the browser says so (R-handover m-8) */}
          <Button onClick={onRetry}>{TEXT.retry}</Button>
        </div>
      );
      break;
    case 'ready':
      body = empty ? emptyBlock : children;
      break;
  }

  return (
    <div ref={frame} class="state-frame" aria-busy={state === 'loading' ? 'true' : 'false'}>
      {body}
    </div>
  );
}
