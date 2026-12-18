import type { ComponentChildren } from 'preact';

import type { Day } from '../../domain/types';
import { userHour } from '../../lib/day-part';
import { fmt } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { sliders } from '../../ui/icons';

export interface HomeHeadProps {
  day: Day;
  now: Date;
  /** «اليوم 16 من الدورة 1», when the day is in a cycle. */
  cycle: string | null;
  /** The morning journal of today is saved (or waiting in the outbox). */
  morningSaved: boolean;
  /** The one primary action of the page (NextStep), beside the customize button. */
  next: ComponentChildren;
  /** The layout is read: the customize button can open. */
  canCustomize: boolean;
  onCustomize(): void;
  /** What is said beside the button when the sheet's code could not be fetched. */
  failure?: ComponentChildren;
}

/** The greeting of the hour on the person's clock: the morning until noon, then the evening. */
export function greeting(now: Date): string {
  return userHour(now) < 12 ? 'صباح الخير' : 'مساء الخير';
}

/** The head of the home page (the prototype): a greeting, the date as the title the eye reads, one line with the day
 *  of the cycle and the morning, and the two actions. The page's own heading is «الرئيسية», named for a screen reader
 *  as the side panel names it; the date is what the eye reads first. */
export function HomeHead({ day, now, cycle, morningSaved, next, canCustomize, onCustomize, failure }: HomeHeadProps) {
  return (
    <div class="home-head">
      <div class="home-titles">
        <h1 class="visually-hidden">الرئيسية</h1>
        <p class="home-eyebrow">{greeting(now)}</p>
        <p class="home-date">{fmt.day(day)}</p>
        <p class="home-sub">
          {cycle !== null && (
            <>
              <span class="home-cycle">{cycle}</span>
              <span aria-hidden="true"> · </span>
            </>
          )}
          <span>{morningSaved ? 'يومية الصباح محفوظة' : 'يومية الصباح لم تُحفظ بعد'}</span>
        </p>
      </div>
      <div class="home-actions">
        {canCustomize && (
          <button type="button" class="btn btn-quiet home-customize" aria-label="تخصيص الرئيسية" aria-haspopup="dialog" onClick={onCustomize}>
            <Icon icon={sliders} />
            <span class="home-customize-word">تخصيص</span>
          </button>
        )}
        {next}
        {failure}
      </div>
    </div>
  );
}
