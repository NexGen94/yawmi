import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { LinkButton } from '../home/LinkButton';

/** What today asks of the journal, in one action (the mock's `ReviewJournal`): the morning first, then
 *  closing the day, and once both are written only a way to look at it, which is not the primary action. */
export function TodaySlot({ today, done }: { today: Day; done: { morning: boolean; evening: boolean } }) {
  let action;
  if (!done.morning) action = <LinkButton href="/day/morning" variant="primary">بدء يومية الصباح</LinkButton>;
  else if (!done.evening) action = <LinkButton href="/day/evening" variant="primary">إغلاق اليوم</LinkButton>;
  else action = <LinkButton href="/day/evening">عرض يومية اليوم</LinkButton>;
  return (
    <section class="review-today" aria-label="اليوم">
      <p class="review-today-date">
        <span>{fmt.day(today)}</span> <span class="review-hijri" dir="auto">{fmt.hijri(today)}</span>
      </p>
      {action}
    </section>
  );
}
