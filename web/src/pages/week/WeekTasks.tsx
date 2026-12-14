import { useState } from 'preact/hooks';

import type { Day } from '../../domain/types';
import { Button } from '../../ui/Button';
import { Chips } from '../../ui/Chips';
import { Field } from '../../ui/Field';
import { checkText, TASK_TITLE_MAX, TaskInvalid } from '../../tasks/save-task';
import type { TaskItem } from '../../tasks/types';
import { dueWord, SAVE_FAILED } from '../../tasks/words';
import type { WeekTasks as Grouped } from '../../week/model';
import { ADD, ADD_DAY, ADD_LABEL, ADD_PLACEHOLDER, DAY_EMPTY, dayTitle, LATE, TASKS_EMPTY, TODAY, WAITING } from '../../week/words';
import { dayNumber, weekdayName } from '../calendar/words';
// the rows are the tasks page's own (check, title, late line): one look for a task wherever it is
import '../tasks/tasks.css';

export interface WeekTasksProps {
  days: readonly Day[];
  grouped: Grouped;
  today: Day;
  /** The day the add starts on. */
  addOn: Day;
  /** Queues a new task; resolves with true when it was queued. */
  onAdd(task: { title: string; due_day: Day }): Promise<boolean>;
  onTick(task: TaskItem): void;
}

/** A task of the week: its check (its own 44px button) and its title, a link to the task in the tasks
 *  page. A late one says its day; one still in the outbox says «بانتظار الإرسال». */
function Row({ task, today, late, onTick }: { task: TaskItem; today: Day; late: boolean; onTick(task: TaskItem): void }) {
  const when = late ? dueWord(task.due_day, today) : null;
  return (
    <li class={late ? 'task-row task-late' : 'task-row'} data-task={task.id} data-state={task.done ? 'done' : 'open'}>
      <button
        type="button"
        class="task-check"
        aria-pressed={task.done ? 'true' : 'false'}
        aria-label={`إنجاز: ${task.title}`}
        onClick={() => onTick(task)}
      >
        <span class="check-mark check-circle" aria-hidden="true">
          <svg viewBox="0 0 24 24" focusable="false">
            {task.done && <path d="M5.5 12.5l4.25 4.25L18.5 8" fill="none" stroke="currentColor" />}
          </svg>
        </span>
      </button>
      <div class="task-text">
        <a class="task-title week-task-title" href={`/tasks?task=${encodeURIComponent(task.id)}`}>
          <bdi>{task.title}</bdi>
        </a>
        {(when !== null || task.pending) && (
          <p class="task-sub">
            {task.pending && <span class="task-wait">{WAITING}</span>}
            {when !== null && (
              <span class="task-when">
                <span class="task-dot" aria-hidden="true" />
                {when.text}
              </span>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

function Group({ id, title, tasks, today, late, onTick }: { id: string; title: string; tasks: readonly TaskItem[]; today: Day; late: boolean; onTick(task: TaskItem): void }) {
  return (
    <section class={late ? 'week-group week-group-late' : 'week-group'} aria-labelledby={id}>
      <div class="week-group-head">
        <h3 id={id}>{title}</h3>
        {tasks.length > 0 && <span class="week-count">{tasks.length}</span>}
      </div>
      {tasks.length === 0 ? (
        <p class="week-quiet">{DAY_EMPTY}</p>
      ) : (
        <ul class="task-list">
          {tasks.map((task) => (
            <Row key={task.id} task={task} today={today} late={late} onTick={onTick} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The add of the week: a title, the day among the seven (today when the week holds it), Enter adds.
 *  An empty title is said under the field, nothing is sent. */
function QuickAdd({ days, addOn, onAdd }: Pick<WeekTasksProps, 'days' | 'addOn' | 'onAdd'>) {
  const [title, setTitle] = useState('');
  const [day, setDay] = useState<Day>(addOn);
  const [said, setSaid] = useState<string | undefined>();
  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    try {
      const text = checkText(title, null).title;
      if (await onAdd({ title: text, due_day: day })) {
        setTitle('');
        setSaid(undefined);
      } else {
        setSaid(SAVE_FAILED);
      }
    } catch (error: unknown) {
      if (!(error instanceof TaskInvalid)) throw error;
      setSaid(error.message);
    }
  };
  return (
    <form class="task-quick week-quick" onSubmit={(event) => void submit(event)} noValidate>
      <div class="task-quick-row">
        <Field
          label={ADD_LABEL}
          placeholder={ADD_PLACEHOLDER}
          value={title}
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
          error={said}
          onInput={(value) => {
            setTitle(value);
            if (said !== undefined) setSaid(undefined);
          }}
        />
        <Button type="submit" class="task-quick-add">
          {ADD}
        </Button>
      </div>
      <Chips
        label={ADD_DAY}
        options={days.map((d) => ({ value: d, label: `${weekdayName(d)} ${dayNumber(d)}` }))}
        selected={[day]}
        onChange={(next) => setDay(next.find((d) => d !== day) ?? day)}
      />
    </form>
  );
}

/** The tasks of the week by their day, the late ones from before it first, and the add on top. */
export function WeekTasks({ days, grouped, today, addOn, onAdd, onTick }: WeekTasksProps) {
  return (
    <>
      <QuickAdd key={days[0]} days={days} addOn={addOn} onAdd={onAdd} />
      {grouped.count === 0 ? (
        <p class="week-none">{TASKS_EMPTY}</p>
      ) : (
        <div class="week-groups">
          {grouped.overdue.length > 0 && <Group id="week-late" title={LATE} tasks={grouped.overdue} today={today} late onTick={onTick} />}
          {grouped.byDay.map(({ day, tasks }) => (
            <Group
              key={day}
              id={`week-day-${day}`}
              title={day === today ? `${dayTitle(day)} · ${TODAY}` : dayTitle(day)}
              tasks={tasks}
              today={today}
              late={false}
              onTick={onTick}
            />
          ))}
        </div>
      )}
    </>
  );
}
