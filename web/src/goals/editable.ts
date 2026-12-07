// `GET /v1/goals` for a page that edits what it shows. An edit answers with the row as it is now
// shown, and that row replaces the one on screen at once; a creation or an undo answers with something
// else, so the plan is read again. Neither goes back to «loading»: the page, and the field being worked
// in, stay.
//
// The newest response always wins: a reading of the plan that was asked for before a later one never
// replaces it, and a reload of the first reading (a retry, coming back online) reaches the screen
// even after an edit has been laid over the plan.
//
// The plan is kept together with the scope it was read under (SEC-5): it is saved only while that scope
// is still the one in force, a refetch that comes back after the person changed is dropped, and an edit
// reply is refused earlier, in `send` (goals/edits.ts), so nothing of one person's plan is shown to,
// or saved for, the next.

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { api } from '../api/client';
import { unwrap } from '../api/unwrap';
import { type ScopeTicket, scopeTicket, ticketHolds, writeCache } from '../data/cache';
import type { QueryResult } from '../data/query';
import { mayAct } from '../sync/scope';
import { goalsQueryKey, useGoals } from './data';
import type { CardFull, GoalsOut, MilestoneFull } from './types';

export interface EditableGoals extends QueryResult<GoalsOut> {
  replaceMilestone(row: MilestoneFull): void;
  replaceCard(row: CardFull): void;
  /** Reads the plan again, keeping what is on screen until it comes. */
  refetch(): Promise<void>;
}

/**
 * Whether a plan read under `ticket` may be laid on the screen or saved now: the scope is still the one
 * it was read in, and the page is not held (SEC-5). A reading asked for after the person left already
 * carries the new scope's ticket, so the ticket alone does not refuse it.
 */
const mayWrite = (ticket: ScopeTicket): boolean => ticketHolds(ticket) && mayAct();

/** A plan and the scope it was read under. */
interface Scoped {
  plan: GoalsOut;
  ticket: ScopeTicket;
}

export function useEditableGoals(): EditableGoals {
  const goals = useGoals();
  // What the screen shows once something newer than the first reading has come.
  const [shown, setShown] = useState<Scoped | undefined>(undefined);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // The first reading, with its scope. A reading without one is not kept: a fresh ticket would
  // belong to whoever is signed in now, not to the person it was read for.
  const loaded = useRef<Scoped | undefined>(undefined);
  loaded.current = goals.data !== undefined && goals.ticket !== undefined ? { plan: goals.data, ticket: goals.ticket } : undefined;
  const asked = useRef(0);

  // Every reading of the first query (a reload too) is newer than what an edit laid over the plan, unless the
  // page is held or the reading's scope is gone (`mayWrite`): then this layer keeps the plan it already shows
  // and saves nothing. The reading itself is still the query's own `data` (shown, not kept: SEC-7 R4).
  useEffect(() => {
    if (loaded.current !== undefined && mayWrite(loaded.current.ticket)) setShown(loaded.current);
  }, [goals.data, goals.ticket]);

  // What the screen shows is the saved copy too: after an edit or a refetch, /goals opened offline
  // shows the plan as it is now, not the first reading of the visit (R-handover M-6).
  useEffect(() => {
    if (shown !== undefined && mayWrite(shown.ticket)) void writeCache(goalsQueryKey, shown.plan, shown.ticket).catch(() => undefined);
  }, [shown]);

  const change = useCallback((apply: (plan: GoalsOut) => GoalsOut): void => {
    // The scope is asked here, never inside the updater: `mayWrite` can notify listeners, and a
    // state updater must stay pure.
    const base = shownRef.current ?? loaded.current;
    if (base === undefined || !mayWrite(base.ticket)) return;
    setShown((now) => {
      const current = now ?? loaded.current;
      return current === undefined ? now : { plan: apply(current.plan), ticket: current.ticket };
    });
  }, []);
  const replaceMilestone = useCallback(
    (row: MilestoneFull): void => change((plan) => ({ ...plan, milestones: plan.milestones.map((m) => (m.page_id === row.page_id ? row : m)) })),
    [change],
  );
  const replaceCard = useCallback(
    (row: CardFull): void => change((plan) => ({ ...plan, cards: plan.cards.map((c) => (c.page_id === row.page_id ? row : c)) })),
    [change],
  );
  const refetch = useCallback(async (): Promise<void> => {
    asked.current += 1;
    const mine = asked.current;
    const ticket = scopeTicket();
    try {
      const plan = unwrap(await api.GET('/v1/goals'));
      // only the reading asked for last is kept, and only for the scope it was asked in
      if (mine === asked.current && mayWrite(ticket)) setShown({ plan, ticket });
    } catch {
      // the plan on screen stays; the next load tells the truth
    }
  }, []);

  const data = shown?.plan ?? goals.data;
  return { ...goals, data, ticket: shown?.ticket ?? goals.ticket, replaceMilestone, replaceCard, refetch };
}
