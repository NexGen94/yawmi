// What the meditation page reads: `GET /v1/breath/sessions?kind=meditation` over the last two weeks (a
// week of any start fits in it), kept as a saved copy like every page. The key is its own, never
// `breath-sessions`: a meditation row must not reach the breathing means, and the reverse.

import { useEffect, useRef } from 'preact/hooks';

import { api } from '../api/client';
import { unwrap } from '../api/unwrap';
import type { BreathSessionOut } from '../breath/calc';
import { type QueryResult, useQuery } from '../data/query';
import { fromOrdinal, toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';

export const meditationQueryKey = 'meditation-sessions';
/** Fourteen days hold the current week whatever day it starts on. */
export const HISTORY_DAYS = 14;

export function useMeditationSessions(today: Day): QueryResult<BreathSessionOut[]> {
  const from = fromOrdinal(toOrdinal(today) - HISTORY_DAYS + 1);
  const query = useQuery<BreathSessionOut[]>(meditationQueryKey, () =>
    api
      .GET('/v1/breath/sessions', { params: { query: { from, to: today, kind: 'meditation' } } })
      .then(unwrap)
      .then((list) => list.items),
  );
  // The day turned over while the page was open: the range moves with it.
  const first = useRef(today);
  const reload = query.reload;
  useEffect(() => {
    if (first.current === today) return;
    first.current = today;
    reload();
  }, [today, reload]);
  return query;
}
