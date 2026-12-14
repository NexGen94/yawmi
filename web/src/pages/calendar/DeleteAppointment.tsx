import { useState } from 'preact/hooks';

import { api } from '../../api/client';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import type { CalendarItem } from './data';
import { NEW_WORDS } from './NewSheet';

export const DELETE_WORDS = {
  title: 'حذف الموعد؟',
  confirm: 'حذف الموعد',
  deleted: 'حُذف الموعد',
} as const;

/** The question before an appointment is deleted (the sample's «حذف الموعد»): one primary that deletes,
 *  «إلغاء» that keeps it. The server hides it (`deleted_at`); a 404 is one already gone. Editing an
 *  appointment from the web is a follow-up. */
export function DeleteAppointment({ item, onClose, onDeleted }: { item: CalendarItem; onClose(): void; onDeleted(title: string): void }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | undefined>();

  const remove = async (): Promise<void> => {
    if (busy || item.source_ref === null) return;
    setBusy(true);
    let gone = false;
    try {
      const { response } = await api.DELETE('/v1/appointments/{appointment_id}', { params: { path: { appointment_id: item.source_ref } } });
      gone = response.ok || response.status === 404;
    } catch {
      gone = false;
    }
    setBusy(false);
    if (gone) onDeleted(item.title);
    else setSaid(NEW_WORDS.deleteLost);
  };

  return (
    <Dialog
      open
      title={DELETE_WORDS.title}
      onClose={onClose}
      actions={
        <>
          <Button variant="primary" disabled={busy} onClick={() => void remove()}>
            {DELETE_WORDS.confirm}
          </Button>
          <Button onClick={onClose}>إلغاء</Button>
        </>
      }
    >
      <p>{`«${item.title}» يُحذف من التقويم، ولا يُستعاد من هنا.`}</p>
      {said !== undefined && (
        <p class="field-hint" role="alert">
          {said}
        </p>
      )}
    </Dialog>
  );
}
