import { createPortal } from 'preact';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';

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
 *  live region is one element of the toast (`.toast-live`), made once and empty until a message comes; only the
 *  notice inside it comes and goes. It stands in the page's dock; while a dialog or a sheet is open the same element
 *  is moved into that layer's status host (between the body and the footer), so «تراجع» is inside the layer's focus
 *  trap and reading order, and the message is not announced again: nothing is created or removed, the element only
 *  changes place, and the focus that was on «تراجع» is given back to it. When the layer closes it is back in the dock.
 *  «تراجع» is a visible button, not a keyboard shortcut. */
export function Toast({ message, subject, action, onDismiss }: ToastProps) {
  const host = useLayerNotice();
  const dock = useRef<HTMLDivElement>(null);
  // The one live region: made once, detached, put in the dock or in the layer by the effect below.
  const slot = useMemo(() => {
    const el = document.createElement('div');
    el.className = 'toast-live';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    return el;
  }, []);
  // The control of the notice that had the focus last, while it still has it (a removal of the layer sends no event).
  const held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const onIn = (event: FocusEvent): void => {
      held.current = event.target instanceof HTMLElement ? event.target : null;
    };
    const onOut = (event: FocusEvent): void => {
      if (event.relatedTarget !== null) held.current = null;
    };
    slot.addEventListener('focusin', onIn);
    slot.addEventListener('focusout', onOut);
    return () => {
      slot.removeEventListener('focusin', onIn);
      slot.removeEventListener('focusout', onOut);
      slot.remove();
    };
  }, [slot]);
  useLayoutEffect(() => {
    const target = host ?? dock.current;
    if (target === null || slot.parentElement === target) return;
    target.appendChild(slot);
    // in the dock it is the page's status; in a layer it is only a polite live region, because the layer may hold a
    // status of its own (the sheet of the board's cards says the place of a card in one)
    if (host === null) slot.setAttribute('role', 'status');
    else slot.removeAttribute('role');
    const back = held.current;
    if (back?.isConnected && slot.contains(back) && (document.activeElement === null || document.activeElement === document.body)) back.focus();
  }, [host, slot]);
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
      <div class="toast-dock" ref={dock} />
      {createPortal(notice, slot)}
    </>
  );
}
