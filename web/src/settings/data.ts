// The settings of the person (`GET` and `PATCH /v1/settings`). Reading keeps a saved copy like every
// page; saving is a settings call: it needs the network and is never queued (design 13.1, ruling 22).
// The server's `digits` is applied the moment it is known.

import { useCallback, useEffect, useState } from 'preact/hooks';

import { api } from '../api/client';
import type { components } from '../api/schema';
import { unwrap } from '../api/unwrap';
import { mayAct, type ScopeTicket, scopeFetch, scopeTicket, ticketHolds, writeCache } from '../data/cache';
import { storageLimits } from '../data/limits';
import { type QueryResult, useQuery } from '../data/query';
import { applyCalendar } from './calendar';
import { applyDigits } from './digits';
import { applySynced, unsentKeys } from './synced-merge';

export type SettingsOut = components['schemas']['SettingsOut'];
export type SettingsPatch = components['schemas']['SettingsPatch'];

/** Shared with the goals page, which reads the same copy for its table columns. */
export const settingsQueryKey = 'settings';

// The shell reads the settings once at the start (`useSessionSettings`), so the calendar of the person
// is in force on a page that never reads them. The page opened first usually reads them too: it takes
// that reading instead of asking again, once, so the start still makes one request per reader as
// before. Only the shell offers a reading; a page never leaves one for the next, and a save or a change
// of person drops it.
const OFFER_MS = 10_000;
/** The server's clock (the Date of the answer) for each answer read from the network, and the synced keys this
 *  device had not yet sent when it was asked (the answer cannot hold them). */
const serverClocks = new WeakMap<SettingsOut, number>();
const unsentWhenAsked = new WeakMap<SettingsOut, Promise<ReadonlySet<string>>>();
let offered: { promise: Promise<SettingsOut>; at: number; ticket: ScopeTicket } | undefined;

/** Drops the reading the shell offered (it left, the settings were saved, or the person changed). */
export function dropOfferedSettings(): void {
  offered = undefined;
}

function readSettings(offer: boolean): Promise<SettingsOut> {
  // The scope the reading was asked in, not a database name: the name cannot tell A from A, B, A.
  const ticket = scopeTicket();
  if (!offer && offered !== undefined && ticketHolds(offered.ticket) && Date.now() - offered.at < OFFER_MS) {
    const { promise } = offered;
    offered = undefined;
    return promise;
  }
  // read as the request leaves: a change sent while it is out may not be in the answer
  const unsent = unsentKeys();
  const promise = api.GET('/v1/settings').then((result) => {
    const body = unwrap(result);
    // the server's clock with this answer only: a saved copy read later has none
    const at = Date.parse(result.response.headers.get('Date') ?? '');
    if (!Number.isNaN(at)) serverClocks.set(body, at);
    unsentWhenAsked.set(body, unsent);
    return body;
  });
  if (offer) {
    const made = { promise, at: Date.now(), ticket };
    offered = made;
    // a reading that failed is offered to no one
    promise.catch(() => {
      if (offered === made) offered = undefined;
    });
  }
  return promise;
}

export interface UseSettings {
  /** The settings as last read or saved. */
  data: SettingsOut | undefined;
  query: QueryResult<SettingsOut>;
  /** Saves the keys of `patch` (the others stay); true when the server took it. Never throws. */
  save(patch: SettingsPatch): Promise<boolean>;
}

export function useSettings(options: { offer?: boolean } = {}): UseSettings {
  const offer = options.offer === true;
  const query = useQuery<SettingsOut>(settingsQueryKey, () => readSettings(offer));
  // What a save laid over the reading, with the scope it was saved in.
  const [saved, setSaved] = useState<{ body: SettingsOut; ticket: ScopeTicket } | undefined>(undefined);
  // A newer reading replaces what a save laid over the old one.
  useEffect(() => setSaved(undefined), [query.data]);
  const data = saved?.body ?? query.data;
  const dataTicket = saved?.ticket ?? query.ticket;

  // The effect runs after paint, so the person can change between accepting the data and now: the
  // digits are applied (in memory and on this device) only while the scope the data came with holds (SEC-5).
  useEffect(() => {
    if (data !== undefined && dataTicket !== undefined && ticketHolds(dataTicket)) {
      applyDigits(data.digits);
      applyCalendar(data);
      applySynced(data, dataTicket, serverClocks.get(data) ?? null, unsentWhenAsked.get(data));
    }
  }, [data, dataTicket]);

  const save = useCallback(async (patch: SettingsPatch): Promise<boolean> => {
    const ticket = scopeTicket();
    // The ticket guards what is kept, never what is sent: a stale tab was just moved to the stored
    // person, and this page's text is the previous person's, so nothing goes out (SEC-5).
    if (!mayAct()) return false;
    // The request is tied to the same person: a refresh that brings another person's token sends nothing.
    const fetch = scopeFetch();
    try {
      const result = await api.PATCH('/v1/settings', { body: patch, signal: AbortSignal.timeout(storageLimits.settingsSaveMs), fetch });
      if (!ticketHolds(ticket)) return false;
      const body = unwrap(result);
      dropOfferedSettings();
      setSaved({ body, ticket });
      // the saved copy answers offline too: a reload without a connection shows what was saved
      void writeCache(settingsQueryKey, body, ticket).catch(() => undefined);
      return true;
    } catch {
      // No connection, a timeout, a refusal, a dead session (the shell shows pairing) or a refresh
      // that failed for a passing reason (R-handover M-5): the server did not take it.
      return false;
    }
  }, []);

  return { data, query, save };
}
