// What the calendar reads: one `GET /v1/calendar?from=&to=` for the span on screen, through the typed
// client and `useQuery` (so the last answer is the saved copy offline). The reply is used only when it is
// the one for this span: `useQuery` keeps the old answer while the next is on its way, and drawing it
// would put last week's marks on this week's days.

import { useEffect, useState } from 'preact/hooks';

import { api } from '../../api/client';
import type { components } from '../../api/schema';
import { unwrap } from '../../api/unwrap';
import { readCache, scopeTicket, ticketHolds } from '../../data/cache';
import { type QueryState, useQuery } from '../../data/query';
import type { Span } from './model';

export type CalendarItem = components['schemas']['CalendarItem'];
export type CalendarOut = components['schemas']['CalendarOut'];
export type ItemKind = CalendarItem['kind'];
export type ItemStatus = CalendarItem['status'];

/** The key of a span's saved copy. */
export const calendarKey = (from: string, to: string): string => `calendar:${from}:${to}`;

export interface CalendarRead {
  state: QueryState;
  /** The items are a saved copy (the connection is down). */
  stale: boolean;
  items: CalendarItem[];
  /** The days of the span that are the weekly rest day in force on them (V3-06, the server's
   *  `rest_days`: each change from its own day on). Null when they are not known: a saved copy from
   *  before the field, or no answer yet. Nothing is guessed then, not even Friday. */
  restDays: ReadonlySet<string> | null;
  reload(): void;
}

/** The rest days of a reply, or null for a reply (a saved copy) that has none. */
export const restDaysOf = (reply: CalendarOut | undefined): ReadonlySet<string> | null =>
  reply?.rest_days === undefined ? null : new Set(reply.rest_days);

const isFor = (reply: CalendarOut | undefined, span: Span): reply is CalendarOut =>
  reply !== undefined && reply.from === span.from && reply.to === span.to;

export function useCalendarItems(span: Span): CalendarRead {
  const key = calendarKey(span.from, span.to);
  const read = useQuery(key, (signal) =>
    api.GET('/v1/calendar', { params: { query: { from: span.from, to: span.to } }, signal }).then(unwrap),
  );
  const reply = isFor(read.data, span) ? read.data : undefined;
  const fresh = reply !== undefined;
  // For one render after the span changed, `useQuery` still says «ready» with the old reply.
  const state: QueryState = read.state === 'ready' && !fresh ? 'loading' : read.state;
  return {
    state,
    stale: read.stale && fresh,
    items: reply?.items ?? [],
    restDays: restDaysOf(reply),
    reload: read.reload,
  };
}

/** The saved copy of a span whose reading failed with an error (not a lost connection): `useQuery` drops
 *  its data then, but the page keeps showing what it last had. */
/** A saved reading of a span: its items and the rest days it named. */
export interface SavedCopy {
  items: CalendarItem[];
  restDays: ReadonlySet<string> | null;
}

export function useSavedCopy(span: Span, enabled: boolean): SavedCopy | undefined {
  const key = calendarKey(span.from, span.to);
  const [saved, setSaved] = useState<{ key: string; copy: SavedCopy } | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const ticket = scopeTicket(); // a copy read for one person is never shown to the next (SEC-5)
    void readCache<CalendarOut>(key)
      .then((copy) => {
        // the rest days come with the items (V3-06 review round 2): a saved copy keeps its shading
        if (alive && ticketHolds(ticket) && isFor(copy?.value, span)) setSaved({ key, copy: { items: copy.value.items, restDays: restDaysOf(copy.value) } });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key, enabled]);
  return enabled && saved?.key === key ? saved.copy : undefined;
}
