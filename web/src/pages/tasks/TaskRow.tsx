import { FavoriteToggle } from '../../ui/FavoriteToggle';
import { doneDayOf } from '../../tasks/buckets';
import type { TaskItem } from '../../tasks/types';
import { doneWord, dueWord } from '../../tasks/words';
import type { Day } from '../../domain/types';

export interface TaskRowProps {
  task: TaskItem;
  today: Day;
  /** The title of the goal the task belongs to; null: none, or the goal is not known. */
  goal: string | null;
  /** The goal is the section's: no chip on the row. */
  hideGoal?: boolean;
  /** Show «لليوم» on an overdue row. */
  showToToday?: boolean;
  onTick(task: TaskItem): void;
  onOpen(task: TaskItem): void;
  onToToday(task: TaskItem): void;
}

function Cloud() {
  return (
    <svg class="task-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M7 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 8.6 4.7 4.7 0 0 0 7 18z" fill="none" stroke="currentColor" />
    </svg>
  );
}

function NoteMark() {
  return (
    <svg class="task-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 4.5h12v15H6zM9 9h6M9 12.5h6M9 16h3" fill="none" stroke="currentColor" />
    </svg>
  );
}

/** One task: the check mark (its own button, 44px), the title (opens the form), and a line of words:
 *  the day, a note mark, the goal. «بانتظار الإرسال» with a cloud while a change of it is still in the
 *  outbox. An overdue row has one quiet action, «لليوم». */
export function TaskRow({ task, today, goal, hideGoal = false, showToToday = false, onTick, onOpen, onToToday }: TaskRowProps) {
  const late = !task.done && task.due_day !== null && task.due_day < today;
  const when = task.done ? doneWord(doneDayOf(task), today) : dueWord(task.due_day, today);
  return (
    <li
      class={late ? 'task-row task-late' : 'task-row'}
      data-task={task.id}
      data-state={task.done ? 'done' : 'open'}
      data-pending={task.pending ? '' : undefined}
    >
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
        <button type="button" class="task-title" aria-haspopup="dialog" onClick={() => onOpen(task)}>
          <bdi>{task.title}</bdi>
        </button>
        <p class="task-sub">
          {task.pending && (
            <span class="task-wait">
              <Cloud />
              بانتظار الإرسال
              <span class="visually-hidden">، محفوظة على هذا الجهاز</span>
            </span>
          )}
          <span class="task-when">
            {late && <span class="task-dot" aria-hidden="true" />}
            {when.text}
            {when.full !== null && <span class="visually-hidden">{`، ${when.full}`}</span>}
          </span>
          {task.note !== null && (
            <span class="task-note">
              <NoteMark />
              <span class="visually-hidden">فيها ملاحظة</span>
            </span>
          )}
          {!hideGoal && goal !== null && task.goal_ref !== null && (
            <a class="task-goal" href={`/goals/${encodeURIComponent(task.goal_ref)}`} aria-label={`${goal}، فتح الهدف`}>
              {goal}
            </a>
          )}
        </p>
      </div>
      <div class="task-end">
        {showToToday && late && (
          <button type="button" class="task-act" aria-label={`لليوم: ${task.title}`} onClick={() => onToToday(task)}>
            لليوم
          </button>
        )}
        {/* a done task is not kept among the favorites (the page drops it from them), so it has no star */}
        {!task.done && <FavoriteToggle kind="task" itemRef={task.id} title={task.title} context={task.title} />}
      </div>
    </li>
  );
}
