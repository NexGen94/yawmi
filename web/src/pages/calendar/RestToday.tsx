import { useEffect, useRef, useState } from 'preact/hooks';

import { api } from '../../api/client';
import type { Day } from '../../domain/types';

import { restCandidates } from '../../habits/rest-day';
import { type TakeBackTally, useHabitsToday } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { scopeTicket, ticketHolds } from '../../sync/scope';
import { Button } from '../../ui/Button';
import { RestDayDialog } from '../habits/RestDayDialog';
import { REST_TODAY, REST_UNREAD } from './words';

export interface RestTodayProps {
  /** The day the rest is offered for (today on the person's calendar): every log it queues names it. */
  day: Day;
  /** The rest is queued: the sentence to show, and the way back while its logs are still unsent (it tells
   *  how many it took back, found sent, and left while another tab was sending). */
  onRested(message: string, undo: () => Promise<TakeBackTally>): void;
  /** The rest's logs left the outbox (sent by the outbox's own scheduled send, or taken back): the page
   *  reads the calendar again. The rest never forces a send, so «تراجع» keeps its window. */
  onSettled(): void;
  /** The rest was not queued: the sentence that says why (the day could not be read again). */
  onRefused(message: string): void;
}

const habitsWord = (n: number): string => (n === 1 ? 'عادة واحدة' : fmt.countAfter(n, 'habit'));

/** «يوم راحة لهذا اليوم» in the day panel of today (V3-06, plan 3.4): the habits page's own rest day, the
 *  same rule and the same logs (`restCandidates`, a vacation log per habit due today with nothing logged),
 *  so it never overwrites a log. Today only: the server takes no log for a day ahead. The count is on the
 *  button, the question says what it covers, and the page's notice offers «تراجع». Nothing shows when no
 *  habit qualifies or the habits are not read yet. */
/** The habits with a log on `day` on the server now (another device may have logged since the page read
 *  it), or null when the server cannot be asked: then nothing is queued (V3-06 review round 2), since the
 *  page's own reading may be older than a completion made elsewhere. */
async function loggedOn(day: Day): Promise<ReadonlySet<string> | null> {
  try {
    const { data, response } = await api.GET('/v1/habit-logs', { params: { query: { from: day, to: day } } });
    if (!response.ok || data === undefined) return null;
    return new Set(data.logs.filter((log) => log.day === day).map((log) => log.habit_code));
  } catch {
    return null;
  }
}

export function RestToday({ day, onRested, onSettled, onRefused }: RestTodayProps) {
  const habits = useHabitsToday();
  const [asking, setAsking] = useState(false);
  const [waiting, setWaiting] = useState<readonly string[]>([]);
  // one rest at a time, from the confirm until its logs are queued (V3-06 review round 2): the dialog
  // closes at once, and a second confirm while the day is read again would queue a second rest
  const busy = useRef(false);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    if (waiting.length === 0) return;
    const still = habits.items.some((item) => waiting.includes(item.habit.code) && item.unsent === true);
    if (still) return;
    setWaiting([]);
    onSettled();
  }, [habits.items, waiting, onSettled]);
  const candidates = habits.loaded ? restCandidates(habits.items) : [];
  if (candidates.length === 0 && !asking && !working) return null;

  // The person is decided at the confirm (before any await), and «تراجع» takes back exactly the events this
  // rest queued, never a log made since, and nothing once the person changed (isolation review of 22dc036f).
  // The day is read again from the server first, and each log names the day it was offered for (V3-06
  // review: a vacation would otherwise replace a completion made on another device, the server keeping
  // the later write; that rule, I-10, is the server's and stays as it is).
  const confirm = async (): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    const ticket = scopeTicket();
    const offered = candidates.map((item) => item.habit.code);
    setAsking(false);
    const queued: string[] = [];
    let codes: string[] = [];
    try {
      // a habit logged since (on another device) is left as it is: a rest never replaces a log
      const logged = await loggedOn(day);
      if (!ticketHolds(ticket)) return;
      if (logged === null) {
        onRefused(REST_UNREAD);
        return;
      }
      codes = offered.filter((code) => !logged.has(code));
      for (const code of codes) {
        // the person may change while a log is queued: nothing more is queued for anyone (isolation review)
        if (!ticketHolds(ticket)) break;
        const id = await habits.vacation(code, day);
        if (id !== undefined) queued.push(id);
      }
    } finally {
      busy.current = false;
      setWorking(false);
      habits.clearLast();
      if (queued.length > 0 && ticketHolds(ticket)) {
        setWaiting(codes);
        onRested(`يوم راحة اليوم: ${habitsWord(queued.length)}`, async () => {
          if (!ticketHolds(ticket)) return { taken: 0, gone: queued.length, busy: 0 };
          return habits.takeBack(queued);
        });
      }
    }
  };

  return (
    <>
      <Button class="cal-rest" aria-haspopup="dialog" disabled={working} onClick={() => !busy.current && setAsking(true)}>
        {`${REST_TODAY} (${fmt.num(candidates.length)})`}
      </Button>
      <RestDayDialog open={asking} count={candidates.length} onConfirm={() => void confirm().catch(() => undefined)} onClose={() => setAsking(false)} />
    </>
  );
}
