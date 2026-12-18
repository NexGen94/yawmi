import { useEffect, useState } from 'preact/hooks';

import { resolveSession, SESSION_UNRESOLVED } from '../data/session-core';
import { startOver } from '../data/start-over';
import { reloadPage } from '../lib/navigate';
import { onScopeChange, sessionUnresolved } from '../sync/scope';
import { Button } from '../ui/Button';

/**
 * The neutral locked state while the outcome of a change of person is unknown (a pairing or a
 * sign-in got no answer and the connection is gone): it covers the page, nothing is sent from any
 * queue (`canFlush`), and «إعادة المحاولة» asks the server again whose session is in force. Once
 * settled, the page loads again for whoever it is. «الخروج والبدء من جديد» is always offered beside it
 * (issue 81): it needs one answer from the server, not a good one, so an account that was disabled or
 * deleted never traps the page; without a connection it keeps the lock and says a connection is needed.
 */
export function SessionLock() {
  const [open, setOpen] = useState(() => sessionUnresolved() !== null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => onScopeChange(() => setOpen(sessionUnresolved() !== null)), []);
  if (!open) return null;

  const retry = async (): Promise<void> => {
    setBusy(true);
    setNote(null);
    try {
      await resolveSession();
      reloadPage();
    } catch (error) {
      if (sessionUnresolved() === null) {
        // Settled: the previous session goes on, or nobody is signed in. Load again either way.
        reloadPage();
        return;
      }
      setNote((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const leave = async (): Promise<void> => {
    setBusy(true);
    setNote(null);
    try {
      await startOver();
    } catch (error) {
      setNote((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <div class="session-lock" role="alertdialog" aria-modal="true" aria-labelledby="session-lock-title" aria-describedby="session-lock-text">
      <section class="card session-lock-card">
        <h2 id="session-lock-title" class="card-title">
          {SESSION_UNRESOLVED}
        </h2>
        <p id="session-lock-text" class="session-lock-text">
          لا يُعرف بعدُ أيّ حساب مفتوح على هذا المتصفح، فلا يُرسَل شيء حتى يتأكد ذلك.
        </p>
        <p class="session-lock-text" aria-live="polite">
          {note ?? ''}
        </p>
        <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void retry()}>
          إعادة المحاولة
        </button>
        <p class="session-lock-text">إن تعذّر التأكد، يمكن الخروج والبدء من جديد. التسجيلات التي لم تُرسَل تبقى محفوظة لهذا الحساب على هذا الجهاز.</p>
        <Button variant="quiet" disabled={busy} onClick={() => void leave()}>
          الخروج والبدء من جديد
        </Button>
      </section>
    </div>
  );
}
