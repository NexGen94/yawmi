// V2-P9: the celebrations switch («العرض») and the one celebration a day. Both stay on this device, in the
// person's own store (`kv` is per person), like the digits: a celebration is a moment on this screen, not
// data of the account. The milestones themselves are the server's and never depend on this switch.
// Every read and write takes the scope before its first `await` and acts only while it holds (SEC-5).

import { useEffect, useState } from 'preact/hooks';

import { kvGet, kvSetFor, scopeTicket, ticketHolds } from '../data/cache';
import { onPersonChange } from '../sync/scope';

const ENABLED = 'celebrations';
const SHOWN_ON = 'celebrated-on';
const listeners = new Set<() => void>();

// Another person on this device: what any open switch shows is read again from their own store.
onPersonChange(() => {
  for (const listener of listeners) listener();
});

/** Whether celebrations are shown on this device (on unless switched off). */
export async function celebrationsEnabled(): Promise<boolean> {
  const saved = await kvGet<unknown>(ENABLED).catch(() => undefined);
  return saved !== false;
}

/** Switches celebrations on or off; true when it was saved for the person in force. */
export async function setCelebrationsEnabled(next: boolean): Promise<boolean> {
  const saved = await kvSetFor(ENABLED, next, scopeTicket()).catch(() => false);
  if (saved) for (const listener of listeners) listener();
  return saved;
}

/** Whether a celebration may be shown on `day` (the person's today): only with the switch on and only the
 *  first time that day. Taking it marks the day, so the next surface that asks the same day shows none. */
export async function takeCelebration(day: string): Promise<boolean> {
  const ticket = scopeTicket();
  if (!(await celebrationsEnabled())) return false;
  const last = await kvGet<unknown>(SHOWN_ON).catch(() => undefined);
  if (last === day || !ticketHolds(ticket)) return false;
  return kvSetFor(SHOWN_ON, day, ticket).catch(() => false);
}

/** The switch for a component: `undefined` while it is read, then its value, read again when it changes. */
export function useCelebrationsEnabled(): boolean | undefined {
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      const ticket = scopeTicket();
      void celebrationsEnabled().then((value) => {
        if (alive && ticketHolds(ticket)) setEnabled(value);
      });
    };
    listeners.add(read);
    read();
    return () => {
      alive = false;
      listeners.delete(read);
    };
  }, []);
  return enabled;
}
