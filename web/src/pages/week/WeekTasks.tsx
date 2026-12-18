import { useEffect, useRef, useState } from 'preact/hooks';

import { fmt } from '../../lib/format';

import type { Day } from '../../domain/types';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { Segmented } from '../../ui/Segmented';
import { checkText, TASK_TITLE_MAX, TaskInvalid } from '../../tasks/save-task';
import type { TaskItem } from '../../tasks/types';
import { dueWord, SAVE_FAILED } from '../../tasks/words';
import type { WeekTasks as Grouped } from '../../week/model';
import { ADD, ADD_DAY, ADD_LABEL, ADD_PLACEHOLDER, DAY_EMPTY, dayTitle, LATE, TASKS_EMPTY, TODAY, WAITING } from '../../week/words';
import { dayNumber, weekdayName } from '../calendar/words';
// the rows are the tasks page's own (check, title, late line): one look for a task wherever it is
import '../tasks/tasks.css';

export interface WeekTaskListProps {
  grouped: Grouped;
  today: Day;
  onTick(task: TaskItem): void;
}

export interface QuickAddProps {
  days: readonly Day[];
  /** The day the add starts on. */
  addOn: Day;
  /** Queues a new task; resolves with true when it was queued. */
  onAdd(task: { title: string; due_day: Day }): Promise<boolean>;
  /** A day picked on the strip (`n` counts the picks): the add moves to it and its title takes the focus. */
  pick?: { day: Day; n: number };
}

/** A task of the week: its check (its own 44px button) and its title, a link to the task in the tasks
 *  page. An open one due before today says how late it is, in whichever group it is; one still in the
 *  outbox says «بانتظار الإرسال». */
function Row({ task, today, onTick }: { task: TaskItem; today: Day; onTick(task: TaskItem): void }) {
  const late = !task.done && task.due_day !== null && task.due_day < today;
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
        <a class="task-title wk-task-title" href={`/tasks?task=${encodeURIComponent(task.id)}`}>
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

interface GroupProps {
  id: string;
  title: string;
  tasks: readonly TaskItem[];
  today: Day;
  /** The group of the late ones from before the week (its heading is marked as such). */
  late: boolean;
  onTick(task: TaskItem): void;
}

function Group({ id, title, tasks, today, late, onTick }: GroupProps) {
  return (
    <section class={late ? 'wk-group wk-group-late' : 'wk-group'} aria-labelledby={id}>
      <div class="wk-group-head">
        <h3 id={id}>{title}</h3>
        {tasks.length > 0 && <span class="wk-count">{fmt.num(tasks.length)}</span>}
      </div>
      {tasks.length === 0 ? (
        <p class="wk-quiet">{DAY_EMPTY}</p>
      ) : (
        <ul class="task-list">
          {tasks.map((task) => (
            <Row key={task.id} task={task} today={today} onTick={onTick} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** The add of the week: a title, then the day among the seven (one choice: a radio group; today when
 *  the week holds it), then the button; Enter adds. An empty title or a write the device refused is said
 *  under the field and nothing is lost. It works whatever the task list's state: the outbox takes it. */
export function QuickAdd({ days, addOn, onAdd, pick }: QuickAddProps) {
  const [title, setTitle] = useState('');
  const [day, setDay] = useState<Day>(addOn);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (pick === undefined || !days.includes(pick.day)) return;
    setDay(pick.day);
    form.current?.querySelector<HTMLInputElement>('input:not([type="radio"])')?.focus();
  }, [pick?.n]);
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
    <form ref={form} class="task-quick wk-quick" onSubmit={(event) => void submit(event)} noValidate>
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
      <Segmented
        label={ADD_DAY}
        showLabel
        options={days.map((d) => ({ value: d, label: `${weekdayName(d)} ${dayNumber(d)}` }))}
        value={day}
        onChange={setDay}
      />
      <Button type="submit" class="wk-quick-add">
        {ADD}
      </Button>
    </form>
  );
}

/** The tasks of the week by their day, the late ones from before it first. */
export function WeekTaskList({ grouped, today, onTick }: WeekTaskListProps) {
  if (grouped.count === 0) return <p class="wk-none">{TASKS_EMPTY}</p>;
  return (
    <div class="wk-groups">
      {grouped.overdue.length > 0 && <Group id="wk-late" title={LATE} tasks={grouped.overdue} today={today} late onTick={onTick} />}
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
  );
}
