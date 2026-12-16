import { Ring } from '../../charts/Ring';
import { toOrdinal, weekdayOf } from '../../domain/days';
import { Icon } from '../../ui/Icon';
import { leaf } from '../../ui/icons';
import type { DayStat } from '../../week/model';
import { dayTitle, habitsLine, REST_DAY, STRIP, tasksLine, TODAY } from '../../week/words';
import { dayNumber, WEEKDAYS_SHORT, weekdayName } from '../calendar/words';

export interface DayStripProps {
  stats: readonly DayStat[];
  /** The habits are known (the calendar answered, or a saved copy is shown); else the strip says «…». */
  habitsKnown: boolean;
  /** The tasks are known (the list answered, or a saved copy is shown); else the strip says «…». */
  tasksKnown: boolean;
}

const UNKNOWN = '…';

/** The seven days in one row of seven equal columns, at every width (no second line, no sideways
 *  scroll: V3-06): each with the share of its habits done (a ring), its tasks due and done, today marked
 *  by a word and `aria-current`, and the weekly rest day in force shaded and named «يوم راحة» (the
 *  server says which day it is, each change from its own day on). Not controls: nothing to press. The
 *  classes are the page's own (`wk-`), apart from the habits page's strip of the last seven days. */
export function DayStrip({ stats, habitsKnown, tasksKnown }: DayStripProps) {
  return (
    <ol class="wk-days" aria-label={STRIP}>
      {stats.map((s) => (
        <li
          key={s.day}
          class="wk-day"
          data-day={s.day}
          data-past={s.past ? 'true' : undefined}
          data-rest={s.rest ? 'true' : undefined}
          aria-current={s.today ? 'date' : undefined}
        >
          <span class="wk-day-head">
            <span class="wk-day-name" aria-hidden="true">
              {weekdayName(s.day)}
            </span>
            <span class="wk-day-abbr" aria-hidden="true">
              {WEEKDAYS_SHORT[weekdayOf(toOrdinal(s.day))]}
            </span>
            <span class="wk-day-num" aria-hidden="true">
              {dayNumber(s.day)}
            </span>
            <span class="visually-hidden">{dayTitle(s.day)}</span>
            {s.today && <span class="wk-today">{TODAY}</span>}
          </span>
          <span class="wk-day-ring">
            {habitsKnown && s.ratio !== null ? (
              <Ring value={s.ratio} label={`العادات، ${dayTitle(s.day)}`} size={40} figure={false} />
            ) : (
              <span class="wk-ring-empty" aria-hidden="true" />
            )}
          </span>
          {s.rest && (
            <span class="wk-day-rest">
              <Icon icon={leaf} size={16} />
              <span>{REST_DAY}</span>
            </span>
          )}
          <span class="wk-day-lines">
            <span>{habitsKnown ? habitsLine(s.habits.done, s.habits.due) : UNKNOWN}</span>
            <span>{tasksKnown ? tasksLine(s.tasks.done, s.tasks.due) : UNKNOWN}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
