// The outbox laid over the server's tasks, in the order the events were queued. A queued tick changes
// `done` only; a queued `task_saved` replaces title, day, goal, note, time, alerts, done and archived (what the server
// will do with it). An archived task is not a row.

import type { components } from '../api/schema';
import type { OutboxEvent } from '../sync/outbox';
import type { TaskItem } from './types';

type GoalTaskOut = components['schemas']['GoalTaskOut'];

/** A task that is only in the outbox goes after the server's rows of its day. */
const LAST = Number.MAX_SAFE_INTEGER;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const orNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function fromServer(row: GoalTaskOut): TaskItem {
  return {
    id: row.id,
    title: row.title,
    due_day: row.due_day,
    goal_ref: row.goal_ref,
    note: row.note ?? null,
    due_time: row.due_time ?? null,
    alert_minutes: row.alert_minutes ?? [],
    done: row.done_at !== null,
    done_at: row.done_at,
    archived: row.archived,
    position: row.position,
    pending: false,
    pendingSave: false,
  };
}

/** The time and the alerts after a queued save, as the server will store them: a key that is there sets
 *  them, one left out keeps the row's, and no day means neither. */
function scheduleFrom(payload: Record<string, unknown>, row: TaskItem | undefined): Pick<TaskItem, 'due_time' | 'alert_minutes'> {
  if (typeof payload.due_day !== 'string') return { due_time: null, alert_minutes: [] };
  const time = 'due_time' in payload ? orNull(payload.due_time) : (row?.due_time ?? null);
  const sent = payload.alert_minutes;
  const alerts = 'alert_minutes' in payload ? (Array.isArray(sent) ? sent.filter((m): m is number => typeof m === 'number') : []) : (row?.alert_minutes ?? []);
  return { due_time: time, alert_minutes: alerts };
}

/** The server's tasks with the queued events over them (`waiting`: the ids of the events still in the outbox;
 *  without it every event is taken as waiting). Rows the server does not list come only from a
 *  queued `task_saved`; a tick for a task nobody has changes nothing. */
export function applyOverlay(
  server: readonly GoalTaskOut[],
  events: readonly OutboxEvent[],
  waiting?: ReadonlySet<string>,
): TaskItem[] {
  const rows = new Map<string, TaskItem>(server.map((row) => [row.id, fromServer(row)]));
  for (const event of events) {
    // An event the outbox has already sent still counts for the row, but the row no longer waits for it.
    const live = waiting === undefined || waiting.has(event.id);
    const payload: unknown = event.payload;
    if (!isRecord(payload) || typeof payload.task_id !== 'string') continue;
    const id = payload.task_id;
    if (event.type === 'goal_task_set') {
      const row = rows.get(id);
      if (row === undefined || typeof payload.done !== 'boolean') continue;
      rows.set(id, { ...row, done: payload.done, done_at: payload.done ? new Date(event.occurred_at ?? 0).toISOString() : null, pending: row.pending || live });
    } else if (event.type === 'task_saved') {
      if (typeof payload.title !== 'string' || typeof payload.done !== 'boolean') continue;
      const row = rows.get(id);
      rows.set(id, {
        id,
        title: payload.title,
        due_day: orNull(payload.due_day),
        goal_ref: orNull(payload.goal_ref),
        note: orNull(payload.note),
        ...scheduleFrom(payload, row),
        done: payload.done,
        // the server stamps the time of the save on a done task (so does the row until it is sent)
        done_at: payload.done ? new Date(event.occurred_at ?? 0).toISOString() : null,
        archived: payload.archived === true,
        position: row?.position ?? LAST,
        pending: (row?.pending ?? false) || live,
        pendingSave: (row?.pendingSave ?? false) || live,
      });
    }
  }
  return [...rows.values()].filter((t) => !t.archived);
}
