import { useRef, useState } from 'preact/hooks';

import { signOut } from '../../auth/client';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog } from '../../ui/Dialog';
import { ClaimDialog } from './ClaimDialog';

/** The account signed in, from GET /v1/me. */
export interface AccountInfo {
  email: string | null;
  isOwner: boolean;
}

export interface SessionSectionProps {
  deviceName?: string;
  disabled?: boolean;
  /** This device has a session. Without one there is nothing to sign out of. */
  paired?: boolean;
  /** The account of the session; absent while unknown (offline, or a device from before accounts). */
  account?: AccountInfo;
  /** Open the claim dialog at once (the sign-in it needed came back with `?claim=1`). */
  claimOpen?: boolean;
  onLogout?(): void | Promise<void>;
}

/** «الحساب»: who is signed in, this device, the sign-out, and for an account that is not the owner a
 *  quiet way to link the data from before accounts. */
export function SessionSection({ deviceName, disabled, paired = true, account, claimOpen = false, onLogout }: SessionSectionProps) {
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [claiming, setClaiming] = useState(claimOpen);
  // The word about unsent events, in the page's own dialog, not the browser's English
  // window.confirm (R-handover m-7). `answer` settles the logout's wait.
  const [asking, setAsking] = useState<string | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const confirmUnsent = (message: string): Promise<boolean> =>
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
        await signOut({ confirmUnsent });
      }
    } catch {
      setLogoutError('تعذّر تسجيل الخروج');
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <Card title="الحساب" class="settings-card">
      {account !== undefined && (
        <dl class="settings-account">
          <div class="settings-account-row">
            <dt>البريد</dt>
            <dd>{account.email ? <bdi dir="ltr">{account.email}</bdi> : '—'}</dd>
          </div>
        </dl>
      )}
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

      {account !== undefined && !account.isOwner && (
        <div class="settings-claim-entry">
          <Button class="settings-link-button" onClick={() => setClaiming(true)} disabled={disabled}>
            ربط بيانات سابقة
          </Button>
        </div>
      )}
      <ClaimDialog open={claiming} onClose={() => setClaiming(false)} />

      <Dialog
        open={asking !== null}
        title="تسجيلات لم تُرسَل"
        onClose={() => reply(false)}
        actions={
          <>
            <Button variant="primary" onClick={() => reply(true)}>
              الخروج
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
