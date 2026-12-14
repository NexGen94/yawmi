import { fmt } from '../../lib/format';
import type { TaskItem } from '../../tasks/types';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';

export interface OpenTasksProps {
  /** The open tasks due on the day of the form or before it. */
  tasks: readonly TaskItem[];
  /** The ids chosen to move when the day is closed. */
  moved: readonly string[];
  /** The day of the form (a task due before it is late). */
  day: string;
  /** «للغد», or «إلى اليوم» when the form closes yesterday. */
  target: 'tomorrow' | 'today';
  onToggle(id: string): void;
}

const VERB = { tomorrow: 'نقل للغد', today: 'نقل إلى اليوم' } as const;
const WHERE = { tomorrow: 'إلى الغد', today: 'إلى اليوم' } as const;

/** «نقل المهام المفتوحة إلى الغد» (V2-P5, 2أ): a toggle a task, saved when the day is closed, so «تراجع»
 *  takes the moves back with the closing. Nothing shows when the day has no open task. */
export function OpenTasks({ tasks, moved, day, target, onToggle }: OpenTasksProps) {
  if (tasks.length === 0) return null;
  const count = tasks.filter((t) => moved.includes(t.id)).length;
  return (
    <section class="day-section" aria-labelledby="e-tasks">
      <h3 id="e-tasks" class="day-h">
        المهام المفتوحة
      </h3>
      <ul class="day-priorities day-open-tasks">
        {tasks.map((t) => {
          const on = moved.includes(t.id);
          return (
            <li key={t.id} class="day-priority day-open-task">
              <span class="day-open-title">
                <span dir="auto">{t.title}</span>
                {t.due_day !== null && t.due_day < day && <Badge tone="late">{`متأخرة · ${fmt.day(t.due_day)}`}</Badge>}
                {on && <span class="day-note">{`تُنقل ${WHERE[target]}`}</span>}
              </span>
              <Button aria-pressed={on ? 'true' : 'false'} aria-label={`${VERB[target]}: ${t.title}`} onClick={() => onToggle(t.id)}>
                {VERB[target]}
              </Button>
            </li>
          );
        })}
      </ul>
      <p class="day-note" role="status">
        {count > 0 ? `تُنقل ${WHERE[target]} عند إغلاق اليوم: ${fmt.num(count)}` : ''}
      </p>
    </section>
  );
}
