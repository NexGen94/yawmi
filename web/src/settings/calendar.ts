// The time zone and the week start of the person (W4), as `lib/calendar` keeps them. The server's
// settings put them in force (`applyCalendar`, from `useSettings`); the saved copy of the settings
// reply puts them back at the start, so a start without a connection still draws the right day.
// The saved copy is the signed-in person's own (it leaves with the session), so one account's zone
// never serves the next sign-in.

import { useEffect, useState } from 'preact/hooks';

import { readCache, scopeTicket, ticketHolds } from '../data/cache';
import { type Calendar, getCalendar, resetCalendar, setCalendar, subscribeCalendar } from '../lib/calendar';
import { onPersonChange } from '../sync/scope';
import { settingsQueryKey, type SettingsOut } from './data';

// The calendar in memory is one person's. It goes back to the defaults on every change of person, in
// every tab (SEC-5 round 3): a tab that follows another tab's sign-out does not reload, and the next
// person who pairs in that page would otherwise have their days dated in the first person's zone until
// their own settings arrive (or all session, when that read fails). Registered once, when this module
// loads, which is every start of the app (`main.tsx`).
onPersonChange(resetCalendar);

/** Puts the calendar of a settings reply in force; true when it changed (a bad value is ignored). */
export function applyCalendar(settings: Pick<SettingsOut, 'time_zone' | 'week_start'>): boolean {
  return setCalendar({ timeZone: settings.time_zone, weekStart: settings.week_start });
}

/**
 * At the start: the calendar of the saved settings reply (the server's answer replaces it). The copy is
 * the person's in force when this starts (SEC-5): the scope is taken before the first `await`, and what was
 * read is put in force only while that scope holds, so a person who signs in or out meanwhile never gets
 * the zone of the one who was there.
 */
export async function restoreCalendar(): Promise<void> {
  const ticket = scopeTicket();
  const saved = await readCache<Partial<SettingsOut>>(settingsQueryKey).catch(() => undefined);
  if (!ticketHolds(ticket)) return;
  if (saved?.value) setCalendar({ timeZone: saved.value.time_zone, weekStart: saved.value.week_start });
}

/** The calendar in force; the component draws again when it changes. */
export function useCalendar(): Calendar {
  const [current, setCurrent] = useState<Calendar>(getCalendar);
  useEffect(() => {
    const listener = (): void => setCurrent(getCalendar());
    const stop = subscribeCalendar(listener);
    // a change between the first render and this effect
    listener();
    return stop;
  }, []);
  return current;
}
