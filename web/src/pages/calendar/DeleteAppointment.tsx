import { useRef, useState } from 'preact/hooks';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { mayAct, type ScopeTicket, scopeFetch, scopeTicket, ticketHolds } from '../../data/cache';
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
 *  off while the request is out, and a second press in the same tick does nothing. The read and the delete
 *  are one action for the person in force at the press (SEC-7): if the person changes while they are out,
 *  nothing more is sent, the question closes and nothing is offered back. `onDeleted` gets that person's
 *  ticket, so «تراجع» can be tied to them too. */
export function DeleteAppointment({
  item,
  stored,
  onClose,
  onDeleted,
}: {
  item: CalendarItem;
  stored?: AppointmentOut;
  onClose(): void;
  onDeleted(title: string, stored: AppointmentOut | undefined, ticket: ScopeTicket): void;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | undefined>();
  // the state is read a render late: two presses in one tick would both see `busy` false
  const sending = useRef(false);

  const remove = async (): Promise<void> => {
    if (sending.current || item.source_ref === null) return;
    const id = item.source_ref;
    // the person it is for is decided once, here, before the first await (SEC-7)
    const ticket = scopeTicket();
    if (!mayAct()) {
      setSaid(NEW_WORDS.deleteLost);
      return;
    }
    const fetch = scopeFetch();
    sending.current = true;
    setBusy(true);
    const settle = (): void => {
      sending.current = false;
      setBusy(false);
    };
    const copy = stored ?? (await loadAppointment(item, fetch)) ?? undefined;
    if (!ticketHolds(ticket)) {
      settle();
      onClose();
      return;
    }
    let gone = false;
    try {
      const { response } = await api.DELETE('/v1/appointments/{appointment_id}', { params: { path: { appointment_id: id } }, fetch });
      gone = response.ok || response.status === 404;
    } catch {
      // `UserChanged` too: a token of someone else's sent nothing
      gone = false;
    }
    settle();
    // the question, and the copy «تراجع» would put back, were the last person's
    if (!ticketHolds(ticket)) onClose();
    else if (gone) onDeleted(item.title, copy, ticket);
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
