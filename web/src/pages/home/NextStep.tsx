import { EVENING_FROM_HOUR, userHour } from '../../lib/day-part';
import { fmt } from '../../lib/format';
import { Card } from '../../ui/Card';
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
 *  «إغلاق اليوم». Once the day is closed there is no primary button, only the card «أُغلق اليوم». */
export function NextStep({ now, morningSaved, closed, focusMinutes }: NextStepProps) {
  if (closed) {
    return (
      <Card title="أُغلق اليوم" class="next-step next-step-closed">
        <p class="next-step-note">سُجّل إغلاق اليوم.</p>
        <LinkButton href="/day/evening">تعديل الإغلاق</LinkButton>
      </Card>
    );
  }
  let link: { href: string; label: string };
  if (userHour(now) >= EVENING_FROM_HOUR) link = { href: '/day/evening', label: 'إغلاق اليوم' };
  else if (!morningSaved) link = { href: '/day/morning', label: 'بدء يومية الصباح' };
  else {
    const minutes = focusMinutes === null ? '' : ` ${fmt.count(focusMinutes, 'minute')}`;
    link = { href: '/focus', label: `بدء تركيز${minutes}` };
  }
  return (
    <div class="next-step">
      <LinkButton href={link.href} variant="primary">
        {link.label}
      </LinkButton>
    </div>
  );
}
