// «نقل المهام المفتوحة إلى الغد» of the evening (V2-P5, note 2أ; the one feature v2 still lacked). The
// person chooses; closing the day queues one `task_saved` a task, with its whole state and the next day, and
// the ids go with the closing so «تراجع» takes them back too.

import { discard } from '../../sync/outbox';
import { stateOf } from '../../tasks/save-task';
import { priorityTitle } from './ritual';
import { byDue } from '../../tasks/buckets';
import type { TaskItem, TaskState } from '../../tasks/types';
import type { Day } from '../../domain/types';

/** The open tasks due on `day` or before it, oldest first. */
export function openTasksOf(tasks: readonly TaskItem[], day: Day): TaskItem[] {
  return tasks.filter((t) => !t.done && !t.archived && t.due_day !== null && t.due_day <= day).sort(byDue);
}

/** Queues the chosen open tasks with `to` as their day; stops at once when `holds` says the person of the
 *  tab changed. Resolves with the ids of the events queued. */
export async function moveTasks(
  tasks: readonly TaskItem[],
  ids: readonly string[],
  to: Day,
  save: (task: TaskState) => Promise<{ eventId: string }>,
  holds: () => boolean,
): Promise<string[]> {
  const events: string[] = [];
  for (const task of tasks) {
    if (!ids.includes(task.id) || task.done || task.archived) continue;
    if (!holds()) break;
    events.push((await save({ ...stateOf(task), due_day: to })).eventId);
  }
  return events;
}

/** The open tasks the morning took as priorities (their title, as a priority, is one of `titles`), and the
 *  others. The evening lists the first under the priorities only, so no task shows twice. */
export function splitByPriorities(tasks: readonly TaskItem[], titles: readonly string[]): { taken: TaskItem[]; rest: TaskItem[] } {
  const named = new Set(titles.map((t) => t.trim()));
  const taken = tasks.filter((t) => named.has(priorityTitle(t.title)));
  return { taken, rest: tasks.filter((t) => !taken.includes(t)) };
}

/** Takes back the events of a closing: the task moves through the tasks' own `takeBack` (their list then knows
 *  they were not sent), the rest from the outbox. Resolves with the ids that could not be taken back. */
export async function takeBackWith(
  ids: readonly string[],
  taskEvents: readonly string[],
  takeBackTasks: (ids: readonly string[]) => Promise<string[]>,
): Promise<string[]> {
  const left: string[] = [];
  for (const id of ids.filter((i) => !taskEvents.includes(i))) {
    if (!(await discard(id))) left.push(id);
  }
  left.push(...(await takeBackTasks(ids.filter((id) => taskEvents.includes(id)))));
  return left;
}
