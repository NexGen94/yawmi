// Every write of a task is one event of the outbox, so it works without a connection and is the same path
// online. A save (`task_saved`) always carries the WHOLE state, `done` and `archived` included: leaving
// either out would untick or unarchive the task. A tick is a `goal_task_set`, except while a `task_saved`
// of that task is still queued: the server applies every tick of a batch BEFORE every save, and a tick
// before a creation finds no row (it is lost), and one before an edit moves the clock past the edit so
// the edit is refused. Then the tick travels in a `task_saved` of its own, in the order it was made.

import { uuidv7 } from '../domain/uuidv7';
import { setGoalTask } from '../data/events';
import { enqueue, scheduleFlush } from '../sync/outbox';
import type { NewTask, TaskItem, TaskState } from './types';

export const TASK_TITLE_MAX = 200;
export const TASK_NOTE_MAX = 500;

/** The title is empty or too long, or the note is too long: said in a sentence for the person. */
export class TaskInvalid extends Error {}

export const TITLE_EMPTY = 'العنوان فارغ: كلمة أو كلمتان تكفيان.';
export const TITLE_LONG = `العنوان أطول من ${TASK_TITLE_MAX} حرف.`;
export const NOTE_LONG = `الملاحظة أطول من ${TASK_NOTE_MAX} حرف.`;

const length = (text: string): number => [...text].length;

/** The state a `TaskItem` holds, for a save. */
export function stateOf(task: TaskItem): TaskState {
  return {
    id: task.id,
    title: task.title,
    due_day: task.due_day,
    goal_ref: task.goal_ref,
    note: task.note,
    due_time: task.due_time ?? null,
    alert_minutes: task.alert_minutes ?? [],
    done: task.done,
    archived: task.archived,
  };
}

/** The time and the alerts a save carries: none of them without a day (the server refuses a time without
 *  one), and only the keys the caller knows (a key left out keeps what the server has). */
export function scheduleOf(task: NewTask | TaskState): { due_time?: string | null; alert_minutes?: number[] } {
  const out: { due_time?: string | null; alert_minutes?: number[] } = {};
  if (task.due_time !== undefined) out.due_time = task.due_day === null ? null : task.due_time;
  if (task.alert_minutes !== undefined) out.alert_minutes = task.due_day === null ? [] : [...task.alert_minutes];
  return out;
}

/** The title and the note as they are saved, or a `TaskInvalid` with the sentence to show. */
export function checkText(title: string, note: string | null): { title: string; note: string | null } {
  const cleanTitle = title.trim();
  if (cleanTitle === '') throw new TaskInvalid(TITLE_EMPTY);
  if (length(cleanTitle) > TASK_TITLE_MAX) throw new TaskInvalid(TITLE_LONG);
  const cleanNote = note === null ? '' : note.trim();
  if (length(cleanNote) > TASK_NOTE_MAX) throw new TaskInvalid(NOTE_LONG);
  return { title: cleanTitle, note: cleanNote === '' ? null : cleanNote };
}

/**
 * Queues one `task_saved`. A task without an `id` is new (a fresh uuidv7, open, not archived); one with an
 * `id` must say `done` and `archived`. Resolves with the id of the task and of the event.
 */
export async function saveTask(task: NewTask | TaskState): Promise<{ id: string; eventId: string }> {
  const existing = 'id' in task;
  if (existing && (typeof task.done !== 'boolean' || typeof task.archived !== 'boolean')) {
    throw new TypeError('a saved task must carry done and archived');
  }
  const text = checkText(task.title, task.note);
  const id = existing ? task.id : uuidv7();
  const eventId = await enqueue('task_saved', {
    task_id: id,
    title: text.title,
    goal_ref: task.goal_ref,
    due_day: task.due_day,
    note: text.note,
    ...scheduleOf(task),
    done: existing ? task.done : false,
    archived: existing ? task.archived : false,
  });
  scheduleFlush();
  return { id, eventId };
}

/** Ticks or unticks a task (see the top of this file for when it is a save). */
export async function setTaskDone(task: TaskItem, done: boolean): Promise<string> {
  if (task.pendingSave) return (await saveTask({ ...stateOf(task), done })).eventId;
  return setGoalTask(task.id, done);
}
