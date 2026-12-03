import { useState } from 'preact/hooks';

import { DeletionError, type DeletionOutcome, downloadExport, ExportError, NEEDS_CONNECTION, requestDeletion, saveFile } from '../../account/api';
import { wipeAfterDeletion } from '../../account/wipe';
import { DELETED_PATH } from '../../auth/paths';
import { loadFresh } from '../../lib/navigate';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';

/** The word typed in the deletion dialog, besides the button: one step more than a click. */
export const CONFIRM_WORD = 'حذف';

export interface PrivacySectionProps {
  /** The connection is there. Without it the section stays on the page and says what it waits for. */
  online: boolean;
  /** Where the person goes once the account is gone (tests replace it). */
  leave?(status: DeletionOutcome['status']): void;
}

type ExportState = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'error'; message: string };

const defaultLeave = (status: DeletionOutcome['status']): void => loadFresh(`${DELETED_PATH}?s=${status}`);

/** «الخصوصية وبياناتي»: the export of the person's data, the way to the AI consent, the two public
 *  documents and the deletion of the account. All of it stays visible whatever the connection is; a
 *  button that needs one says so beside it. The deletion asks in the page's own dialog and again with
 *  a typed word, and its decline button is as plain as the rest. */
export function PrivacySection({ online, leave = defaultLeave }: PrivacySectionProps) {
  const [exportState, setExportState] = useState<ExportState>({ kind: 'idle' });
  const [asking, setAsking] = useState(false);
  const [word, setWord] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const runExport = async (): Promise<void> => {
    if (!online || exportState.kind === 'busy') return;
    setExportState({ kind: 'busy' });
    try {
      saveFile(await downloadExport());
      setExportState({ kind: 'done' });
    } catch (error) {
      setExportState({ kind: 'error', message: error instanceof ExportError ? error.message : 'تعذّر تصدير البيانات الآن. إعادة المحاولة متاحة.' });
    }
  };

  const close = (): void => {
    if (deleting) return;
    setAsking(false);
    setWord('');
    setDeleteError(null);
  };

  const confirmDelete = async (): Promise<void> => {
    if (!online || deleting || word.trim() !== CONFIRM_WORD) return;
    setDeleting(true);
    setDeleteError(null);
    let outcome: DeletionOutcome;
    try {
      outcome = await requestDeletion();
    } catch (error) {
      setDeleteError(error instanceof DeletionError ? error.message : 'تعذّر حذف الحساب الآن، ولم يُحذف شيء. إعادة المحاولة متاحة.');
      setDeleting(false);
      return;
    }
    // The account is gone on the server: this browser forgets it, then the neutral page.
    try {
      await wipeAfterDeletion();
    } finally {
      leave(outcome.status);
    }
  };

  const busy = exportState.kind === 'busy';

  return (
    <Card title="الخصوصية وبياناتي" class="settings-card" id="settings-privacy">
      <div class="settings-privacy-group">
        <h3 class="settings-subhead">بياناتي</h3>
        <p class="settings-note">ملف واحد بصيغة JSON فيه كل ما سُجّل في الحساب. يمكن حفظه قبل أي حذف.</p>
        <div class="settings-actions">
          <Button onClick={() => void runExport()} disabled={!online || busy}>
            {busy ? 'جارٍ التصدير…' : 'تصدير البيانات'}
          </Button>
          {!online && <span class="settings-hint">{NEEDS_CONNECTION}</span>}
        </div>
        <div aria-live="polite" class="settings-privacy-live">
          {exportState.kind === 'done' && <p class="settings-status">تم إنشاء الملف وبدأ تنزيله.</p>}
        </div>
        {exportState.kind === 'error' && (
          <div class="settings-alert" role="alert">
            <p class="settings-error">{exportState.message}</p>
            {!exportState.message.includes('الدخول من جديد') && (
              <Button variant="quiet" onClick={() => void runExport()} disabled={!online}>
                إعادة المحاولة
              </Button>
            )}
          </div>
        )}
      </div>

      <div class="settings-privacy-group">
        <h3 class="settings-subhead">الذكاء الاصطناعي</h3>
        <p class="settings-note">
          لا يُرسل شيء إلى مزوّد الذكاء الاصطناعي دون موافقة، ويمكن منحها وسحبها في أي وقت، ومعها بيان ما يُرسل.
        </p>
        <p class="settings-note">
          <a class="settings-link" href="#settings-ai">إدارة الموافقة في قسم «الذكاء الاصطناعي»</a>
        </p>
      </div>

      <div class="settings-privacy-group">
        <h3 class="settings-subhead">الوثائق</h3>
        <ul class="settings-links">
          <li>
            <a href="/privacy">سياسة الخصوصية</a> <span class="settings-hint">(مسودة)</span>
          </li>
          <li>
            <a href="/terms">شروط الاستخدام</a> <span class="settings-hint">(مسودة)</span>
          </li>
        </ul>
      </div>

      <div class="settings-privacy-group">
        <h3 class="settings-subhead">حذف الحساب</h3>
        <p class="settings-note">يحذف الحساب وكل بياناته من الخادم، ولا يمكن التراجع عنه.</p>
        <div class="settings-actions">
          <Button onClick={() => setAsking(true)} disabled={!online}>
            حذف الحساب
          </Button>
          {!online && <span class="settings-hint">{NEEDS_CONNECTION}</span>}
        </div>
      </div>

      <Dialog
        open={asking}
        title="حذف الحساب"
        onClose={close}
        actions={
          <>
            <Button variant="primary" onClick={() => void confirmDelete()} disabled={!online || deleting || word.trim() !== CONFIRM_WORD}>
              {deleting ? 'جارٍ الحذف…' : 'حذف الحساب نهائياً'}
            </Button>
            <Button onClick={close} disabled={deleting}>
              إلغاء
            </Button>
          </>
        }
      >
        <div class="settings-delete">
          <p>سيُحذف من الخادم كل بيانات الحساب: العادات والمهام والأهداف واليوميات والمزاج والإعدادات والأجهزة المقترنة، ثم يُغلق الحساب.</p>
          <p class="settings-note">
            قد تبقى نسخة مما حُذف في النسخ الاحتياطية للخادم مدةً محدودة ثم تزول معها. التفاصيل في سياسة الخصوصية.
          </p>
          <p class="settings-note">
            لحفظ بيانات الحساب قبل الحذف:{' '}
            <Button variant="quiet" onClick={() => void runExport()} disabled={!online || busy}>
              تصدير البيانات أولاً
            </Button>
          </p>
          <Field
            label={`كتابة كلمة «${CONFIRM_WORD}» للتأكيد`}
            value={word}
            onInput={setWord}
            disabled={deleting}
            autoComplete="off"
          />
          {deleteError !== null && (
            <div class="settings-alert" role="alert">
              <p class="settings-error">{deleteError}</p>
            </div>
          )}
        </div>
      </Dialog>
    </Card>
  );
}
