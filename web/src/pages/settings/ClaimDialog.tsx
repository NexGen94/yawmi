import { useEffect, useRef, useState } from 'preact/hooks';

import { AuthFlowError, supabaseAccessToken } from '../../auth/client';
import { logout } from '../../api/auth';
import { claimOwner, exchangeSession } from '../../auth/exchange';
import { loginPath } from '../../auth/paths';
import { SessionChanged } from '../../auth/session';
import { exclusive } from '../../auth/transition';
import { reloadPage } from '../../lib/navigate';
import { currentUser } from '../../sync/scope';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';

export interface ClaimDialogProps {
  open: boolean;
  onClose(): void;
}

/**
 * «ربط بيانات سابقة»: links the owner's data from before accounts to the account signed in now,
 * with a one-time code issued for this account (POST /v1/auth/claim-owner). The call takes the
 * Supabase token of a sign-in made in this tab; without one the dialog leads to a new sign-in that
 * comes back here. On success a new session is made as the owner (the account now is the owner),
 * the unsent events of the account go along, and the app loads again with the owner's data.
 */
export function ClaimDialog({ open, onClose }: ClaimDialogProps) {
  // The person the dialog was opened for: the claim stops if another tab changed it (re-review 2, S-4).
  const openedFor = useRef<string | null>(currentUser());
  useEffect(() => {
    if (open) openedFor.current = currentUser();
  }, [open]);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const token = supabaseAccessToken();

  const close = (): void => {
    if (working) return;
    setError(null);
    onClose();
  };

  const submit = async (): Promise<void> => {
    const value = code.trim();
    if (value === '' || working || token === null) return;
    setWorking(true);
    setError(null);
    try {
      // One transition, as every other change of person (re-review M-B), in which the person is
      // read again (`exclusive` re-reads the stored one): if another tab changed it while the
      // dialog was open, nothing is claimed, moved or deleted.
      await exclusive(async () => {
        const before = currentUser();
        if (before !== openedFor.current) throw new SessionChanged();
        await claimOwner(token, value);
        // The device of the account before the claim ends on the server (security review of PR 75,
        // S6); the new session is the owner's. A failed logout does not undo the claim: the new
        // exchange replaces the cookie, and the old device then expires on its own.
        await logout().catch(() => undefined);
        await exchangeSession(token, { carryFrom: before });
      });
      reloadPage();
    } catch (err) {
      setError(err instanceof AuthFlowError || err instanceof SessionChanged ? err.message : 'تعذّر الربط الآن. إعادة المحاولة متاحة.');
      setWorking(false);
    }
  };

  return (
    <Dialog
      open={open}
      title="ربط بيانات سابقة"
      onClose={close}
      actions={
        token === null ? (
          <Button onClick={close}>إغلاق</Button>
        ) : (
          <>
            <Button variant="primary" onClick={() => void submit()} disabled={working || code.trim() === ''}>
              {working ? 'جارٍ الربط…' : 'ربط'}
            </Button>
            <Button onClick={close} disabled={working}>
              إلغاء
            </Button>
          </>
        )
      }
    >
      {token === null ? (
        <>
          <p>الربط يحتاج دخولاً حديثاً في هذه النافذة.</p>
          <p>
            <a href={loginPath('/settings?claim=1')}>الدخول من جديد</a>
          </p>
        </>
      ) : (
        <form
          method="post"
          class="settings-claim"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <p class="settings-note">
            كود لمرة واحدة يربط بيانات يومي من قبل الحسابات بهذا الحساب. يصدر الكود لهذا الحساب وحده، ويصلح مدة قصيرة.
          </p>
          <Field
            label="كود الربط"
            value={code}
            onInput={(value) => {
              setCode(value);
              setError(null);
            }}
            autoComplete="off"
            maxLength={32}
            disabled={working}
            placeholder="مثال: ABCD2345"
          />
          {error !== null && (
            <p class="settings-error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </Dialog>
  );
}
