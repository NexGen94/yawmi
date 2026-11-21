// What the goals pages and the home page read: `GET /v1/goals`, from the source it names
// (`goals_source`): the mirror of Notion with its pending edits, or the local tables. The choice of
// table columns is in `columnsData.ts`: only the goals page needs it.

import { useEffect, useState } from 'preact/hooks';

import type { Day } from '../domain/types';
import { onDayChange, todayRiyadh } from '../lib/today';

import { api } from '../api/client';
import { unwrap } from '../api/unwrap';
import { type QueryResult, useQuery } from '../data/query';
import type { GoalsOut, GoalsSource } from './types';

export const goalsQueryKey = 'goals';

export function useGoals(): QueryResult<GoalsOut> {
  return useQuery(goalsQueryKey, () => api.GET('/v1/goals').then(unwrap));
}

/** The source the server named. A reply without the field (a server from before Phase A, or a copy of
 *  the plan saved offline before it) is the mirror: the generated type says required, the saved copy
 *  may not have it. */
export function goalsSourceOf(goals: { goals_source?: GoalsSource } | undefined): GoalsSource {
  return goals?.goals_source ?? 'mirror';
}

/** The local plan has nothing yet: no outcome, no milestone and no card. */
export function isEmptyLocal(goals: GoalsOut): boolean {
  return goals.outcomes.length === 0 && goals.milestones.length === 0 && goals.cards.length === 0;
}

/** Notion has not been copied yet. Only the milestones and the cards are the mirror: the outcomes and
 *  the cycles come from the plan's seed and are there before the first sync, so they do not count. */
export function isEmptyMirror(goals: GoalsOut): boolean {
  return goals.synced_at === null && goals.milestones.length === 0 && goals.cards.length === 0;
}

/** Whether the browser says it is online (and when that changes). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = (): void => setOnline(true);
    const down = (): void => setOnline(false);
    addEventListener('online', up);
    addEventListener('offline', down);
    return () => {
      removeEventListener('online', up);
      removeEventListener('offline', down);
    };
  }, []);
  return online;
}

/** The Riyadh day, moving to the next one at midnight without a reload. */
export function useToday(): Day {
  const [day, setDay] = useState<Day>(() => todayRiyadh());
  useEffect(() => onDayChange(setDay), []);
  return day;
}
