import { EVENING_FROM_HOUR, userHour } from '../../lib/day-part';
import { fmt } from '../../lib/format';
import { LinkButton } from './LinkButton';

export interface NextStepProps {
  /** The current time (read again every minute by the page). */
  now: Date;
  /** The morning journal of today is saved (or waiting in the outbox). */
  morningSaved: boolean;
  /** The evening journal of today exists: the day is closed. */
  closed: boolean;
  /** The minutes of the focus session to offer: the morning's plan, else the daily target; none if unknown. */
  focusMinutes: number | null;
}

/** «What now?»: the ONE prominent button of the page, by the part of the day (the hour on the person's clock).
 *  Before 15:00: «بدء يومية الصباح» until the morning is saved, then «بدء تركيز …». From 15:00:
 *  «إغلاق اليوم». Once the day is closed there is no primary button, only the card «أُغلق اليوم» on the board. */
export function NextStep({ now, morningSaved, closed, focusMinutes }: NextStepProps) {
  // A closed day has no primary button: its card «أُغلق اليوم» is on the board (DayPlanCards.tsx).
  if (closed) return null;
  let link: { href: string; label: string };
  if (userHour(now) >= EVENING_FROM_HOUR) link = { href: '/day/evening', label: 'إغلاق اليوم' };
  else if (!morningSaved) link = { href: '/day/morning', label: 'بدء يومية الصباح' };
  else {
    // the session opens at the minutes the button says (the focus page reads `?minutes=`)
    if (focusMinutes === null) link = { href: '/focus', label: 'بدء تركيز' };
    else link = { href: `/focus?minutes=${focusMinutes}`, label: `بدء تركيز ${fmt.count(focusMinutes, 'minute')}` };
  }
  return (
    <div class="next-step">
      <LinkButton href={link.href} variant="primary">
        {link.label}
      </LinkButton>
    </div>
  );
}
