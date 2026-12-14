import { Ring } from '../../charts/Ring';
import { fmt } from '../../lib/format';
import type { DayStat } from '../../week/model';
import { dayTitle, habitsLine, STRIP, STRIP_SCROLL, tasksLine, TODAY } from '../../week/words';
import { dayNumber, weekdayName } from '../calendar/words';

export interface DayStripProps {
  stats: readonly DayStat[];
  /** The habits are known (the calendar answered, or a saved copy is shown). */
  habitsKnown: boolean;
}

/** The seven days in one row: each with the share of its habits done (a ring), its tasks due and done,
 *  and today marked by a word and `aria-current`. Not controls: nothing to press. On a phone the row
 *  scrolls sideways inside its own frame, which takes the focus so the keyboard can scroll it too. */
export function DayStrip({ stats, habitsKnown }: DayStripProps) {
  return (
    <section class="week-strip-card" aria-label={STRIP}>
      {/* the frame scrolls on a narrow screen: a named, focusable region (axe scrollable-region-focusable) */}
      <div class="week-strip-scroll" role="region" aria-label={STRIP_SCROLL} tabIndex={0}>
        <ol class="week-strip" aria-label={STRIP}>
          {stats.map((s) => (
            <li
              key={s.day}
              class="week-day"
              data-day={s.day}
              data-past={s.past ? 'true' : undefined}
              aria-current={s.today ? 'date' : undefined}
            >
              <span class="week-day-head">
                <span class="week-day-name">{weekdayName(s.day)}</span>
                <span class="week-day-num" aria-hidden="true">
                  {dayNumber(s.day)}
                </span>
                <span class="visually-hidden">{fmt.dayShort(s.day)}</span>
                {s.today && <span class="week-today">{TODAY}</span>}
              </span>
              <span class="week-day-ring">
                {habitsKnown && s.ratio !== null ? (
                  <Ring value={s.ratio} label={`العادات، ${dayTitle(s.day)}`} size={44} figure={false} />
                ) : (
                  <span class="week-ring-empty" aria-hidden="true" />
                )}
              </span>
              <span class="week-day-lines">
                <span>{habitsKnown ? habitsLine(s.habits.done, s.habits.due) : '…'}</span>
                <span>{tasksLine(s.tasks.done, s.tasks.due)}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
