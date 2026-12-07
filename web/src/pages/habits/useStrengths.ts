// The strength of each habit on the board, from the server (`GET /v1/habits/{code}/progress`), the same
// number the detail ring shows. The requests go out together, one per habit in force on screen; a habit
// asked for once on a day is not asked again, so changing the filter costs nothing. A failed answer leaves
// that habit without a number (its row simply draws no line, nothing else changes) and is asked again when
// the connection comes back or the list changes; the copy the detail page saved stands in until then.
// Never computed from the 62 days the page holds: it would drift from the server for a weekly habit.

import { useEffect, useRef, useState } from 'preact/hooks';

import { mayAct, readCache, scopeTicket, ticketHolds, writeCache } from '../../data/cache';
import type { Day } from '../../domain/types';
import { fetchHabitProgress, type ProgressOut, progressQueryKey } from '../../habits/progress';

/** Strength in [0, 1] by habit code, for the day the page shows. */
export function useStrengths(codes: readonly string[], day: Day): ReadonlyMap<string, number> {
  const [known, setKnown] = useState<ReadonlyMap<string, number>>(new Map());
  // In flight or answered: not asked again. A failed request leaves this set, so it can be asked anew.
  const asked = useRef(new Set<string>());
  // Answered by the server: a saved copy that is read later never covers it.
  const answered = useRef(new Set<string>());
  const alive = useRef(true);
  const [reconnected, setReconnected] = useState(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const on = (): void => setReconnected((n) => n + 1);
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, []);

  const wanted = codes.join('|');
  useEffect(() => {
    // The scope these requests are for (SEC-5), taken before the first `await`: a reply that comes after the
    // person changed (or the session ended, or A, B, A) is neither shown nor kept, and the saved copy that
    // is read is the one of this scope.
    const ticket = scopeTicket();
    const show = (id: string, strength: number): void => {
      if (alive.current && ticketHolds(ticket)) setKnown((m) => new Map(m).set(id, strength));
    };
    for (const code of wanted === '' ? [] : wanted.split('|')) {
      const id = `${day}|${code}`;
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void readCache<ProgressOut>(progressQueryKey(code, day))
        .then((saved) => {
          if (saved !== undefined && !answered.current.has(id)) show(id, saved.value.strength);
        })
        .catch(() => undefined);
      void fetchHabitProgress(code)
        .then((progress) => {
          // `null` is «no such habit»: an answer, not a failure.
          if (progress === null || !alive.current || !ticketHolds(ticket)) return;
          answered.current.add(id);
          // a held page shows the reading and keeps nothing (SEC-7 R4); the `show` below is unchanged
          if (mayAct()) void writeCache(progressQueryKey(code, day), progress, ticket).catch(() => undefined);
          show(id, progress.strength);
        })
        .catch(() => {
          asked.current.delete(id);
        });
    }
  }, [wanted, day, reconnected]);

  const today = new Map<string, number>();
  for (const code of codes) {
    const value = known.get(`${day}|${code}`);
    if (value !== undefined) today.set(code, value);
  }
  return today;
}
