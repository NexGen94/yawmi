import { useRef, useState } from 'preact/hooks';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import type { CalendarItem } from './data';
import { loadAppointment } from './edit-appointment';
import { NEW_WORDS } from './NewSheet';

type AppointmentOut = components['schemas']['AppointmentOut'];

export const DELETE_WORDS = {
  title: 'حذف الموعد؟',
  confirm: 'حذف الموعد',
  deleted: 'حُذف الموعد',
} as const;

/** The question before an appointment is deleted (the sample's «حذف الموعد»): one primary that deletes,
 *  «إلغاء» that keeps it. The server hides it (`deleted_at`); a 404 is one already gone. The appointment is
 *  read first when the page does not have it yet (`stored`), so the page can offer «تراجع». The primary is
 *  off while the request is out, and a second press in the same tick does nothing. */
export function DeleteAppointment({
  item,
  stored,
  onClose,
  onDeleted,
}: {
  item: CalendarItem;
  stored?: AppointmentOut;
  onClose(): void;
  onDeleted(title: string, stored: AppointmentOut | undefined): void;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | undefined>();
  // the state is read a render late: two presses in one tick would both see `busy` false
  const sending = useRef(false);

  const remove = async (): Promise<void> => {
    if (sending.current || item.source_ref === null) return;
    sending.current = true;
    setBusy(true);
    const copy = stored ?? (await loadAppointment(item)) ?? undefined;
    let gone = false;
    try {
      const { response } = await api.DELETE('/v1/appointments/{appointment_id}', { params: { path: { appointment_id: item.source_ref } } });
      gone = response.ok || response.status === 404;
    } catch {
      gone = false;
    }
    sending.current = false;
    setBusy(false);
    if (gone) onDeleted(item.title, copy);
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
      <p>{`«${item.title}» يُحذف من التقويم.`}</p>
      {said !== undefined && (
        <p class="field-hint" role="alert">
          {said}
        </p>
      )}
    </Dialog>
  );
}
