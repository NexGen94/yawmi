import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';

import type { components } from '../../api/schema';
import { fmt } from '../../lib/format';
import { impactSentence, type LateItem } from '../../progress/impact';
import { bucketTasks, byDue, doneDayOf } from '../../tasks/buckets';
import { dueWord } from '../../tasks/due-word';
import { goalTitle } from '../../tasks/goals';
import type { TaskItem } from '../../tasks/types';
import type { UseTasks } from '../../tasks/useTasks';
import { scopeTicket, ticketHolds } from '../../sync/scope';
import { Icon } from '../../ui/Icon';
import { clock, plus, target } from '../../ui/icons';
import { Skeleton } from '../../ui/Skeleton';

type GoalsOut = components['schemas']['GoalsOut'];
type LateMilestone = Extract<LateItem, { kind: 'milestone' }>;

export interface TasksCardProps {
  tasks: UseTasks;
  today: string;
  /** How many rows show before «عرض الكل»; null: all of them. */
  limit: number | null;
  /** The milestones of the goals past their day: they are late work too, listed with the late tasks (V3-04). */
  milestones: readonly LateMilestone[];
  /** The plan, for the name of the goal a task serves. */
  goals: GoalsOut | undefined;
  /** Shows what a tick did in the page's one note, with «تراجع» (as the tasks page does). */
  onNote?(note: TaskNote): void;
}

export interface TaskNote {
  message: string;
  /** The task's title, isolated in the note. */
  subject: string;
  undo(): void;
}

function TaskLine({ task, today, goals, onTick }: { task: TaskItem; today: string; goals: GoalsOut | undefined; onTick(task: TaskItem): void }) {
  const late = !task.done && task.due_day !== null && task.due_day < today;
  const goal = task.goal_ref ? goalTitle(goals, task.goal_ref) : null;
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
      <span class="t-body">
        <a class="home-task-title" href={`/tasks?task=${encodeURIComponent(task.id)}`}>
          <bdi>{task.title}</bdi>
        </a>
        <span class="t-meta">
          {task.done ? (
            <span class="chip">أُنجزت اليوم</span>
          ) : late ? (
            <span class="chip late-chip">
              <Icon icon={clock} size={16} />
              {dueWord(task.due_day, today).text}
            </span>
          ) : null}
          {task.pending && (
            <span class="chip home-task-wait">
              بانتظار الإرسال
              <span class="visually-hidden">، محفوظة على هذا الجهاز</span>
            </span>
          )}
          {!task.done && task.due_time && <span class="chip">{`مجدولة ${task.due_time}`}</span>}
          {goal !== null && (
            <span class="chip goal-chip">
              <Icon icon={target} size={16} />
              <bdi>{goal}</bdi>
            </span>
          )}
        </span>
      </span>
    </li>
  );
}

/** A milestone of a goal past its day: a row with the clock, a link to its goal, and the sentence of what it costs. */
function MilestoneLine({ item }: { item: LateMilestone }) {
  return (
    <li class="home-task home-task-late home-task-milestone" data-milestone={item.pageId}>
      <span class="home-task-mark" aria-hidden="true">
        <Icon icon={clock} />
      </span>
      <span class="t-body">
        <a class="home-task-title" href={`/goals/${encodeURIComponent(item.pageId)}`}>
          <bdi>{item.title}</bdi>
        </a>
        <span class="t-meta">
          <span class="chip late-chip">خلف الوتيرة</span>
          <span class="t-impact">{impactSentence(item)}</span>
        </span>
      </span>
    </li>
  );
}

/** «مهام اليوم» (the prototype): the late tasks and the late milestones of the goals first, then those due today, in the
 *  order of their days. A tick keeps its row where it stood; when the last one is done the card says so and keeps the
 *  done ones behind «منجزة اليوم» (§8). A task of another day is on the tasks page. */
export function TasksCard({ tasks, today, limit, milestones, goals, onNote }: TasksCardProps) {
  const { open, finished, late, due } = useMemo(() => {
    const buckets = bucketTasks(tasks.items, today);
    const doneToday = buckets.done.filter((t) => doneDayOf(t) === today);
    const ofToday = (t: TaskItem): boolean => t.due_day !== null && t.due_day <= today;
    return {
      open: buckets.overdue.length + buckets.today.length,
      finished: [...doneToday.filter(ofToday).sort(byDue), ...doneToday.filter((t) => !ofToday(t))],
      late: buckets.overdue,
      due: buckets.today,
    };
  }, [tasks.items, today]);
  const titleId = useId();
  const doneId = useId();
  const [showDone, setShowDone] = useState(false);
  const foldRef = useRef<HTMLButtonElement>(null);
  const allDone = open === 0 && finished.length > 0;
  // The tick that finished the day folds its own row away: the focus goes to the fold that holds it.
  const wasAllDone = useRef(allDone);
  useEffect(() => {
    if (allDone && !wasAllDone.current && document.activeElement === document.body) foldRef.current?.focus();
    wasAllDone.current = allDone;
  }, [allDone]);

  // The rows in reading order: the late tasks with the late milestones, then today's. A task done today stays where it
  // stood while others are open, so a tick never moves a row.
  type Row = { kind: 'task'; task: TaskItem } | { kind: 'milestone'; item: LateMilestone };
  const rows: Row[] = allDone
    ? milestones.map((item) => ({ kind: 'milestone', item }))
    : [
        ...[...late, ...finished.filter((t) => t.due_day !== null && t.due_day < today)].sort(byDue).map((task): Row => ({ kind: 'task', task })),
        ...milestones.map((item): Row => ({ kind: 'milestone', item })),
        ...[...due, ...finished.filter((t) => t.due_day === null || t.due_day >= today)].sort(byDue).map((task): Row => ({ kind: 'task', task })),
      ];
  const shown = limit === null ? rows : rows.slice(0, limit);
  const failed = tasks.state === 'error' && tasks.items.length === 0;
  // no connection on the first reading and no copy on this device: say so, never «لا مهام لليوم»
  const offline = tasks.state === 'offline' && tasks.items.length === 0;
  const loading = tasks.state === 'loading' && tasks.items.length === 0;
  const total = open + finished.length;
  const itemsRef = useRef(tasks.items);
  itemsRef.current = tasks.items;
  /** «تراجع»: the tick leaves the outbox while it is there, else the opposite tick is queued (as on the tasks page). */
  const undoTick = async (task: TaskItem, done: boolean, eventId: string): Promise<void> => {
    const ticket = scopeTicket();
    const left = await tasks.takeBack([eventId]);
    // another person on this device partway: their tick must not be queued for this one
    if (!left.includes(eventId) || !ticketHolds(ticket)) return;
    await tasks.tick(itemsRef.current.find((t) => t.id === task.id) ?? task, !done);
  };
  const tick = (t: TaskItem): void => {
    const done = !t.done;
    void tasks
      .tick(t, done)
      .then((eventId) =>
        onNote?.({
          message: done ? 'أُنجزت' : 'أُعيدت إلى المفتوحة',
          subject: t.title,
          undo: () => void undoTick(t, done, eventId).catch(() => undefined),
        }),
      )
      .catch(() => undefined);
  };

  return (
    <section class="card home-tasks" aria-labelledby={titleId} aria-busy={loading ? 'true' : undefined}>
      <div class="home-card-head">
        <h2 id={titleId} class="card-title">
          مهام اليوم
        </h2>
        {total > 0 && <span class="card-count">{`${fmt.num(finished.length)} من ${fmt.num(total)}`}</span>}
        <a class="home-more" href="/tasks">
          {open > 0 ? `عرض الكل (${fmt.num(open)})` : 'كل المهام'}
        </a>
      </div>
      {failed || offline ? (
        <div class="state-message">
          <p class="state-text">{offline ? 'بلا اتصال: لا نسخة من المهام على هذا الجهاز بعد.' : 'تعذّرت قراءة المهام الآن.'}</p>
          <button type="button" class="btn btn-quiet" onClick={tasks.reload}>
            إعادة المحاولة
          </button>
        </div>
      ) : loading ? (
        <div class="home-task-skeleton">
          <Skeleton blockSize="44px" />
          <Skeleton blockSize="44px" />
          <Skeleton blockSize="44px" />
        </div>
      ) : (
        <>
          {rows.length === 0 && !allDone && <p class="state-text home-task-none">لا مهام لليوم</p>}
          {allDone && <p class="home-task-all">أُنجزت كل مهام اليوم</p>}
          {shown.length > 0 && (
            <ul class="home-task-list">
              {shown.map((row) =>
                row.kind === 'task' ? (
                  <TaskLine key={row.task.id} task={row.task} today={today} goals={goals} onTick={tick} />
                ) : (
                  <MilestoneLine key={`m:${row.item.pageId}`} item={row.item} />
                ),
              )}
            </ul>
          )}
          {allDone && (
            <div class="home-done">
              <button
                ref={foldRef}
                type="button"
                class="home-done-btn"
                aria-expanded={showDone ? 'true' : 'false'}
                aria-controls={doneId}
                onClick={() => setShowDone((was) => !was)}
              >
                {`منجزة اليوم (${fmt.num(finished.length)})`}
              </button>
              <ul class="home-task-list" id={doneId} hidden={!showDone}>
                {finished.map((task) => (
                  <TaskLine key={task.id} task={task} today={today} goals={goals} onTick={tick} />
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <div class="home-card-foot">
        <a class="btn btn-quiet home-new-task" href="/tasks?new=1">
          <Icon icon={plus} />
          مهمة جديدة
        </a>
      </div>
    </section>
  );
}
