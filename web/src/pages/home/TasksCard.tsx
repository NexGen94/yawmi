import { useId, useMemo } from 'preact/hooks';

import { useToday } from '../../lib/use-today';
import { bucketTasks, byDue, doneDayOf } from '../../tasks/buckets';
import type { TaskItem } from '../../tasks/types';
import { dueWord } from '../../tasks/due-word';
import { useTasks } from '../../tasks/useTasks';
import { fmt } from '../../lib/format';
import { LinkButton } from './LinkButton';

export interface TasksCardProps {
  /** How many rows show; the rest are behind «عرض الكل». */
  limit: number;
}

function TaskLine({ task, today, onTick }: { task: TaskItem; today: string; onTick(task: TaskItem): void }) {
  const late = !task.done && task.due_day !== null && task.due_day < today;
  const when = task.done ? 'أُنجزت اليوم' : dueWord(task.due_day, today).text;
  return (
    <li class={late ? 'home-task home-task-late' : 'home-task'} data-task={task.id} data-state={task.done ? 'done' : 'open'} data-pending={task.pending ? '' : undefined}>
      <button
        type="button"
        class="home-task-check"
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
      <a class="home-task-title" href={`/tasks?task=${encodeURIComponent(task.id)}`}>
        <bdi>{task.title}</bdi>
      </a>
      <span class="home-task-when">
        {late && <span class="home-task-dot" aria-hidden="true" />}
        {when}
      </span>
    </li>
  );
}

/** «مهام اليوم»: the tasks that are late, then those due today, in the order of their days, and the ones done today
 *  where they stood (a tick does not move a row). A task of another day is on the tasks page. */
export function TasksCard({ limit }: TasksCardProps) {
  const today = useToday();
  const tasks = useTasks();
  const { rows, open, doneToday } = useMemo(() => {
    const buckets = bucketTasks(tasks.items, today);
    const finished = buckets.done.filter((t) => doneDayOf(t) === today);
    const list = [...buckets.overdue, ...buckets.today, ...finished.filter((t) => t.due_day !== null && t.due_day <= today)].sort(byDue);
    // a task done today with no day, or with a later one, follows the rest
    const rest = finished.filter((t) => !(t.due_day !== null && t.due_day <= today));
    const all = [...list, ...rest];
    return { rows: all, open: buckets.overdue.length + buckets.today.length, doneToday: finished.length };
  }, [tasks.items, today]);
  const shown = rows.slice(0, limit);
  const titleId = useId();
  const failed = tasks.state === 'error' && tasks.items.length === 0;

  return (
    <section class="card home-tasks" aria-labelledby={titleId}>
      <div class="home-card-head">
        <h2 id={titleId} class="card-title">
          مهام اليوم
        </h2>
        {shown.length > 0 && (
          <a class="home-more" href="/tasks">
            {open > 0 ? `عرض الكل (${fmt.num(open)})` : 'المهام'}
          </a>
        )}
      </div>
      {failed ? (
        <div class="state-message">
          <p class="state-text">تعذّرت قراءة المهام الآن.</p>
          <button type="button" class="btn btn-quiet" onClick={tasks.reload}>
            إعادة المحاولة
          </button>
        </div>
      ) : shown.length === 0 ? (
        tasks.state === 'loading' ? (
          <p class="state-text">جارٍ القراءة…</p>
        ) : (
          <div class="state-message">
            <p class="state-text">لا مهام لليوم</p>
            <LinkButton href="/tasks">مهمة جديدة</LinkButton>
          </div>
        )
      ) : (
        <>
          {open === 0 && doneToday > 0 && <p class="home-task-all">أُنجزت مهام اليوم كلها</p>}
          <ul class="home-task-list">
            {shown.map((task) => (
              <TaskLine key={task.id} task={task} today={today} onTick={(t) => void tasks.tick(t, !t.done)} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
