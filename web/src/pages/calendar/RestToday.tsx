import { useState } from 'preact/hooks';

import { restCandidates } from '../../habits/rest-day';
import { useHabitsToday } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { RestDayDialog } from '../habits/RestDayDialog';
import { REST_TODAY } from './words';

export interface RestTodayProps {
  /** The rest is queued: the sentence to show, and the way back while its logs are still unsent (false:
   *  one of them was sent already, so it stays). */
  onRested(message: string, undo: () => Promise<boolean>): void;
}

const habitsWord = (n: number): string => (n === 1 ? 'عادة واحدة' : fmt.countAfter(n, 'habit'));

/** «يوم راحة لهذا اليوم» in the day panel of today (V3-06, plan 3.4): the habits page's own rest day, the
 *  same rule and the same logs (`restCandidates`, a vacation log per habit due today with nothing logged),
 *  so it never overwrites a log. Today only: the server takes no log for a day ahead. The count is on the
 *  button, the question says what it covers, and the page's notice offers «تراجع». Nothing shows when no
 *  habit qualifies or the habits are not read yet. */
export function RestToday({ onRested }: RestTodayProps) {
  const habits = useHabitsToday();
  const [asking, setAsking] = useState(false);
  const candidates = habits.loaded ? restCandidates(habits.items) : [];
  if (candidates.length === 0 && !asking) return null;

  const confirm = async (): Promise<void> => {
    const codes = candidates.map((item) => item.habit.code);
    setAsking(false);
    for (const code of codes) await habits.vacation(code);
    habits.clearLast();
    onRested(`يوم راحة اليوم: ${habitsWord(codes.length)}`, async () => {
      let all = true;
      for (const code of codes) all = (await habits.release(code)) && all;
      return all;
    });
  };

  return (
    <>
      <Button class="cal-rest" aria-haspopup="dialog" onClick={() => setAsking(true)}>
        {`${REST_TODAY} (${fmt.num(candidates.length)})`}
      </Button>
      <RestDayDialog open={asking} count={candidates.length} onConfirm={() => void confirm()} onClose={() => setAsking(false)} />
    </>
  );
}
