import { useLayoutEffect } from 'preact/hooks';

import { CloseButton } from './CloseButton';
import { refreshModalState } from './layer';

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
 *  and goes. The dock stands above the bottom bar and above the footer of an open dialog or sheet
 *  (`--dock-offset`, components.css), and «تراجع» is a visible button, not a keyboard shortcut. */
export function Toast({ message, subject, action, onDismiss }: ToastProps) {
  // A notice that appears while a dialog is open must be reachable at once (the layer leaves the dock out of the
  // inert set and out of the focus trap), and one that goes must not keep a hole in it.
  const shown = message !== '';
  useLayoutEffect(() => {
    refreshModalState();
  }, [shown]);
  useLayoutEffect(
    () => () => {
      queueMicrotask(refreshModalState);
    },
    [],
  );
  return (
    <div class="toast-dock" role="status" aria-live="polite">
      {message && (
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
          {onDismiss && <CloseButton onClose={onDismiss} />}
        </div>
      )}
    </div>
  );
}
