import { Ring } from '../../charts/Ring';
import { toOrdinal, weekdayOf } from '../../domain/days';
import { Icon } from '../../ui/Icon';
import { fmt } from '../../lib/format';
import { leaf, plus } from '../../ui/icons';
import type { DayStat } from '../../week/model';
import { dayTitle, habitsLine, pickDay, REST_DAY, STRIP, tasksLine, TODAY } from '../../week/words';
import { dayNumber, WEEKDAYS_SHORT, weekdayName } from '../calendar/words';

export interface DayStripProps {
  stats: readonly DayStat[];
  /** The habits are known (the calendar answered, or a saved copy is shown); else the strip says «…». */
  habitsKnown: boolean;
  /** The tasks are known (the list answered, or a saved copy is shown); else the strip says «…». */
  tasksKnown: boolean;
  /** A press on a day's «+» picks it as the day of the add (V3-06 review). */
  onPick?(day: string): void;
}

const UNKNOWN = '…';

/** The seven days in one row of seven equal columns, at every width (no second line, no sideways
 *  scroll: V3-06): each with the share of its habits done (a ring), its tasks due and done, today marked
 *  by a word and `aria-current`, and the weekly rest day in force shaded and named «يوم راحة» (the
 *  server says which day it is, each change from its own day on). Its only control is «+», which picks the
 *  day of the add. The
 *  classes are the page's own (`wk-`), apart from the habits page's strip of the last seven days. */
export function DayStrip({ stats, habitsKnown, tasksKnown, onPick }: DayStripProps) {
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
          {/* the short count a phone shows when the lines are too wide for a seventh of the row */}
          {tasksKnown && s.tasks.due > 0 && (
            <span class="wk-day-count" aria-hidden="true">
              {`${fmt.num(s.tasks.done)}/${fmt.num(s.tasks.due)}`}
            </span>
          )}
          {onPick !== undefined && (
            <button type="button" class="icon-btn wk-day-pick" aria-label={pickDay(dayTitle(s.day))} onClick={() => onPick(s.day)}>
              <Icon icon={plus} size={16} />
            </button>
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
