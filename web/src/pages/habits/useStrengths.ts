// The strength of each habit on the board, from the server (`GET /v1/habits/{code}/progress`), the same
// number the detail ring shows. The requests go out together, one per habit in force on screen; a habit
// asked for once on a day is not asked again, so changing the filter costs nothing. A failed or missing
// answer leaves that habit without a number: its row simply draws no line, and nothing else changes.
// Never computed from the 62 days the page holds: it would drift from the server for a weekly habit.

import { useEffect, useRef, useState } from 'preact/hooks';

import { writeCache } from '../../data/cache';
import type { Day } from '../../domain/types';
import { fetchHabitProgress, progressQueryKey } from '../../habits/progress';
import { dbName } from '../../sync/scope';

/** Strength in [0, 1] by habit code, for the day the page shows. */
export function useStrengths(codes: readonly string[], day: Day): ReadonlyMap<string, number> {
  const [known, setKnown] = useState<ReadonlyMap<string, number>>(new Map());
  const asked = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const wanted = codes.join('|');
  useEffect(() => {
    const owner = dbName();
    for (const code of wanted === '' ? [] : wanted.split('|')) {
      const id = `${day}|${code}`;
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void fetchHabitProgress(code)
        .then((progress) => {
          if (progress === null || !alive.current || dbName() !== owner) return;
          void writeCache(progressQueryKey(code, day), progress).catch(() => undefined);
          setKnown((m) => new Map(m).set(id, progress.strength));
        })
        // Not asked again until the page opens anew: a failed row stays quiet rather than flickering.
        .catch(() => undefined);
    }
  }, [wanted, day]);

  const today = new Map<string, number>();
  for (const code of codes) {
    const value = known.get(`${day}|${code}`);
    if (value !== undefined) today.set(code, value);
  }
  return today;
}
