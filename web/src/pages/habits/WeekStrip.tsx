import { dayWithHijri } from '../../habits/dates';
import type { HabitOut } from '../../habits/types';
import { toOrdinal, fromOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';
import type { HabitLogOut } from '../../data/pending';
import { dayStates } from './dayStates';
import { dayWord } from './dayWords';

export interface WeekStripProps {
  habit: HabitOut;
  logs: readonly HabitLogOut[];
  /** The day the page shows: the strip is the 7 days ending on it (not a calendar week). */
  today: Day;
}

/** The last seven days of a habit as seven small marks, oldest first at the start edge. Each mark has a
 *  shape and a word (never colour alone) and is not a control: no tab stop, nothing to press. */
export function WeekStrip({ habit, logs, today }: WeekStripProps) {
  const first = fromOrdinal(toOrdinal(today) - 6);
  const cells = dayStates(habit, logs, first, today, 7);
  const abstain = habit.polarity === 'abstain';
  return (
    <ol class="week-strip" aria-label={`آخر 7 أيام: ${habit.title_ar}`}>
      {cells.map((cell) => (
        <li key={cell.day} class="week-cell" data-state={cell.state} data-today={cell.current ? 'true' : undefined}>
          <span class="week-mark" aria-hidden="true" />
          <span class="visually-hidden">{`${dayWithHijri(cell.day)}: ${dayWord(cell.state, abstain)}`}</span>
        </li>
      ))}
    </ol>
  );
}
