import { useRef, useState } from 'preact/hooks';

import { logout } from '../../data/session';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog } from '../../ui/Dialog';

export interface SessionSectionProps {
  deviceName?: string;
  disabled?: boolean;
  /** This device has a session. Without one there is nothing to sign out of. */
  paired?: boolean;
  onLogout?(): void | Promise<void>;
}

export function SessionSection({ deviceName, disabled, paired = true, onLogout }: SessionSectionProps) {
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  // The question about unsent events, in the page's own dialog, not the browser's English
  // window.confirm (R-handover m-7). `answer` settles the logout's wait.
  const [asking, setAsking] = useState<string | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const confirmDiscard = (message: string): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      answer.current = resolve;
      setAsking(message);
    });
  const reply = (yes: boolean): void => {
    answer.current?.(yes);
    answer.current = null;
    setAsking(null);
  };

  const handleLogout = async () => {
    if (disabled || !paired || loggingOut) return;
    setLogoutError(null);
    setLoggingOut(true);
    try {
      if (onLogout) {
        await onLogout();
      } else {
        await logout({ confirmDiscard });
      }
    } catch {
      setLogoutError('تعذّر تسجيل الخروج');
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <Card title="هذا الجهاز" class="settings-card">
      <div class="settings-device">
        <p class="settings-device-name">{deviceName || '—'}</p>
        <div class="settings-actions">
          <Button
            variant="quiet"
            onClick={() => void handleLogout()}
            disabled={disabled || !paired || loggingOut}
            title={disabled ? 'يحتاج اتصالاً' : undefined}
          >
            خروج
          </Button>
          {disabled && <span class="settings-hint">يحتاج اتصالاً</span>}
          {!paired && !disabled && <span class="settings-hint">هذا الجهاز غير مقترن</span>}
        </div>
      </div>

      {logoutError && (
        <div class="settings-alert" role="alert">
          <p class="settings-error">{logoutError}</p>
          <Button variant="quiet" onClick={() => void handleLogout()} disabled={disabled}>
            إعادة المحاولة
          </Button>
        </div>
      )}

      <Dialog
        open={asking !== null}
        title="تسجيلات لم تُرسَل"
        onClose={() => reply(false)}
        actions={
          <>
            <Button variant="primary" onClick={() => reply(true)}>
              الخروج والحذف
            </Button>
            <Button onClick={() => reply(false)}>إلغاء</Button>
          </>
        }
      >
        <p>{asking}</p>
      </Dialog>
    </Card>
  );
}
