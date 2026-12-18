// The grace use, said once (V3-08, REWARDS §4): «استُعمل يوم سماح لـ«القراءة»، والسلسلة محفوظة». Which uses
// were said stays on this device, in the person's own store (`kv` is per person), like the one celebration a
// day: a note on this screen, not data of the account. The grace days themselves are the server's.

import { useEffect, useState } from 'preact/hooks';

import { kvGet, kvSetFor, type ScopeTicket, ticketHolds } from '../../../data/cache';
import { type AchievementsOut, graceKeysOf, graceNoticeOf } from './data';

const SAID = 'grace-said';
/** The newest keys kept: two days of uses of every habit, with room. */
const KEEP = 60;

/** The grace use to say now, once: marks every recent use said, so the next surface says none. Taken under the
 *  ticket of the read that brought `out` (SEC-7): after a change of person it says and marks nothing, and without
 *  a ticket it never takes a fresh one in its place. */
export async function takeGraceNotice(out: AchievementsOut, ticket: ScopeTicket | undefined): Promise<string | null> {
  if (ticket === undefined || !ticketHolds(ticket)) return null;
  const saved = await kvGet<unknown>(SAID).catch(() => undefined);
  const seen = Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string') : [];
  const notice = graceNoticeOf(out, seen);
  if (notice === null || !ticketHolds(ticket)) return null;
  const next = [...new Set([...seen, ...graceKeysOf(out)])].slice(-KEEP);
  const kept = await kvSetFor(SAID, next, ticket).catch(() => false);
  return kept ? notice.message : null;
}

/** The note for a page holding «إنجازاتي»: the grace use to say, once, and a way to put it away. `read` is the
 *  page's query of «إنجازاتي»: its data and the ticket it was read under. */
export function useGraceNotice(read: { data?: AchievementsOut; ticket?: ScopeTicket }): { message: string | null; dismiss(): void } {
  const out = read.data;
  const [message, setMessage] = useState<string | null>(null);
  const today = out?.today;
  const uses = out === undefined ? '' : graceKeysOf(out).join(',');
  useEffect(() => {
    if (out === undefined || uses === '') return;
    let alive = true;
    void takeGraceNotice(out, read.ticket).then((said) => {
      if (alive && said !== null) setMessage(said);
    });
    return () => {
      alive = false;
    };
    // the uses and the day decide it, not a new object for the same read
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [today, uses]);
  return { message, dismiss: () => setMessage(null) };
}
