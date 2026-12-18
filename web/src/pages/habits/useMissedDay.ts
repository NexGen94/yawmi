// A past day logged from «السجل» on the habit page (V3-08): said in the page's toast, with «تراجع» while it waits in
// the outbox. Every save takes its own ticket and checks it before its note; the note's «تراجع» always carries that
// ticket, so it cannot be made without the person it belongs to, and a change of person drops it (SEC-7).

import { useEffect, useState } from 'preact/hooks';

import type { LogHabitInput } from '../../data/events';
import type { Day } from '../../domain/types';
import type { UseHabitsToday } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { onPersonChange, type ScopeTicket, scopeTicket, ticketHolds } from '../../sync/scope';
import type { ToastProps } from '../../ui/Toast';

type Undo = { eventId: string; ticket: ScopeTicket };
const SENT = 'أُرسل التسجيل؛ التصحيح بتسجيل ذلك اليوم من جديد';

export function useMissedDay(habits: Pick<UseHabitsToday, 'last' | 'undo' | 'reload' | 'logPast'>): {
  toast: ToastProps | null;
  log(code: string, title: string, input: LogHabitInput & { day: Day }): Promise<string | null>;
} {
  const [missed, setMissed] = useState<{ message: string; undo?: Undo } | null>(null);
  useEffect(() => onPersonChange(() => setMissed(null)), []);
  // A log made since (a tick, a skip, a rest) has its own note: the missed day's goes.
  useEffect(() => {
    if (habits.last) setMissed(null);
  }, [habits.last]);

  const undo = async (u: Undo): Promise<void> => {
    const taken = ticketHolds(u.ticket) && (await habits.undo(u.eventId));
    // the person may have changed before or during the undo: their page says nothing of it
    if (!ticketHolds(u.ticket)) return setMissed(null);
    setMissed(taken ? null : { message: SENT });
    habits.reload();
  };

  const log = async (code: string, title: string, input: LogHabitInput & { day: Day }): Promise<string | null> => {
    const ticket = scopeTicket();
    const eventId = await habits.logPast(code, input, ticket);
    if (eventId === null || !ticketHolds(ticket)) return eventId;
    setMissed({ message: `سُجّل ${fmt.day(input.day)}: ${title}`, undo: { eventId, ticket } });
    habits.reload();
    return eventId;
  };

  if (missed === null) return { toast: null, log };
  const u = missed.undo;
  const action = u === undefined ? undefined : { label: 'تراجع', onAction: () => void undo(u) };
  return { toast: { message: missed.message, action, onDismiss: () => setMissed(null) }, log };
}
