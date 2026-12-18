import { boardGroupAt, HABIT_GROUPS } from '../../habits/groups';
import { HabitRow, type HabitRowProps } from '../../habits/HabitRow';
import type { HabitGroup, HabitTodayItem } from '../../habits/useHabitsToday';

export interface HabitGroupsProps {
  items: HabitTodayItem[];
  onTick(code: string): void;
  onAdd(code: string, step: number): void;
  onUntick(code: string): void;
  onSkip(code: string): void;
  /** The habits of the scope before the status filter: «N من M» counts these, not the rows left by the filter. */
  counted?: HabitTodayItem[];
  /** What the board adds to a row: its strength line, the goal it serves, the week strip at its foot. */
  extras?(item: HabitTodayItem): Pick<HabitRowProps, 'strength' | 'why' | 'footer'>;
}

/** The board names its groups as times of the day (prototype V3-00, V3-08); the groups still come from the anchor. */
const BOARD_TITLES: Record<HabitGroup, string> = { after_wake: 'الصباح', free: 'الضحى', before_sleep: 'المساء' };

/** The habits in three groups by their anchor, named «الصباح» «الضحى» «المساء». A group with no habit is not drawn;
 *  each says how many of its habits are done, and the group of the hour says «الآن». Each row also says what its
 *  state is (`showState`). */
export function HabitGroups({ items, counted = items, onTick, onAdd, onUntick, onSkip, extras }: HabitGroupsProps) {
  // by the hour alone: the board does not read the day's journal, so a saved morning does not move «الآن» here
  // before noon as it does on the home page
  const now = boardGroupAt();
  return (
    <>
      {HABIT_GROUPS.map(({ key }) => {
        const inGroup = items.filter((item) => item.group === key);
        if (inGroup.length === 0) return null;
        const ofGroup = counted.filter((item) => item.group === key);
        const done = ofGroup.filter((item) => item.state === 'done').length;
        return (
          <section key={key} class="habit-group">
            <div class="group-head">
              <h2 class="group-title">{BOARD_TITLES[key]}</h2>
              {key === now && <span class="now-tag">الآن</span>}
              <span class="group-count">{`${done} من ${ofGroup.length}`}</span>
            </div>
            <ul class="habit-list">
              {inGroup.map((item) => (
                <HabitRow
                  key={item.habit.code}
                  item={item}
                  showState
                  celebrate
                  {...extras?.(item)}
                  onTick={() => onTick(item.habit.code)}
                  onAdd={(step) => onAdd(item.habit.code, step)}
                  onUntick={() => onUntick(item.habit.code)}
                  onSkip={() => onSkip(item.habit.code)}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
