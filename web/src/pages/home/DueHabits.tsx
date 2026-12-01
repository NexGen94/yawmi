import { groupsCurrentFirst } from '../../habits/groups';
import { HabitRow } from '../../habits/HabitRow';
import type { HabitGroup, HabitTodayItem } from '../../habits/useHabitsToday';
import { Card } from '../../ui/Card';

export interface DueHabitsProps {
  items: HabitTodayItem[];
  /** The group that is «الآن»: shown first, with the tag. */
  current: HabitGroup;
  /** The strength of each habit by code, for the quiet line under its row. */
  strengths: ReadonlyMap<string, number>;
  onTick(code: string): void;
  onAdd(code: string, step: number): void;
  onUntick(code: string): void;
  onSkip(code: string): void;
}

/** The habits due today in three groups, the current one first with «الآن». No group is collapsed;
 *  a done row stays where it is, dimmed, and a tap on it takes an unsent log back. A group with no
 *  habit is not drawn. */
export function DueHabits({ items, current, strengths, onTick, onAdd, onUntick, onSkip }: DueHabitsProps) {
  return (
    <Card title="العادات المستحقة" class="due-habits">
      {groupsCurrentFirst(current).map(({ key, title }) => {
        const inGroup = items.filter((item) => item.group === key);
        if (inGroup.length === 0) return null;
        return (
          <section key={key} class="habit-group" data-current={key === current ? '' : undefined}>
            <div class="group-head">
              <h3 class="group-title">{title}</h3>
              {key === current && <span class="now-tag">الآن</span>}
            </div>
            <ul class="habit-list">
              {inGroup.map((item) => (
                <HabitRow
                  key={item.habit.code}
                  item={item}
                  strength={strengths.get(item.habit.code)}
                  celebrate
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
    </Card>
  );
}
