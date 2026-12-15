import { createPortal } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { CloseButton } from './CloseButton';
import { restoreLayerFocus, useLayerNotice } from './layer';

export interface ToastProps {
  /** What just happened («أُرسل التسجيل»). An empty message keeps the live region mounted but
   *  shows nothing, so the next message is announced. */
  message: string;
  /** The name of what the message is about, when a person wrote it (a task's title): shown after the message, isolated
   *  with <bdi> so a Latin title does not reorder the Arabic sentence around it. */
  subject?: string;
  /** One follow-up action («تراجع»). */
  action?: { label: string; onAction(): void };
  /** Adds a close button. The toast never closes itself: the page decides when it goes. */
  onDismiss?(): void;
}

/** A short note at the bottom of the window, announced politely (role="status"). Keep it mounted
 *  and change `message`: a live region that appears together with its text is not always read. The
 *  dock is the live region and stays in the page while it is empty; only the notice inside it comes
 *  and goes. While a dialog or a sheet is open the notice is drawn inside that layer instead, in its own status host
 *  between the body and the footer (a portal), so «تراجع» is inside the layer's focus trap and reading order; when
 *  the layer closes the notice is back in the dock. «تراجع» is a visible button, not a keyboard shortcut. */
export function Toast({ message, subject, action, onDismiss }: ToastProps) {
  const host = useLayerNotice();
  const shown = message !== '';
  const was = useRef(shown);
  // The notice went (a timer, «تراجع», the close button) while a layer is open: the focus it had must not fall to <body>.
  useLayoutEffect(() => {
    if (was.current && !shown) restoreLayerFocus();
    was.current = shown;
  }, [shown]);
  const notice = shown ? (
    <div class="toast">
      <p class="toast-message" dir="auto">
        {message}
        {subject && (
          <>
            : <bdi>{subject}</bdi>
          </>
        )}
      </p>
      {action && (
        <button type="button" class="toast-action" onClick={action.onAction}>
          {action.label}
        </button>
      )}
      {/* inside a layer the layer has its own «إغلاق»: two with one name would be ambiguous to read and to find */}
      {onDismiss && <CloseButton onClose={onDismiss} label={host === null ? undefined : 'إخفاء الرسالة'} />}
    </div>
  ) : null;
  return (
    <>
      <div class="toast-dock" role="status" aria-live="polite">
        {host === null && notice}
      </div>
      {host !== null && createPortal(notice, host)}
    </>
  );
}
