// Server tasks and outbox events for the tasks tests.

import type { components } from '../../src/api/schema';
import type { OutboxEvent } from '../../src/sync/outbox';

export type GoalTaskOut = components['schemas']['GoalTaskOut'];

let counter = 0;
const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A task as `GET /v1/tasks` returns it. */
export function serverTask(over: Partial<GoalTaskOut> & { n?: number } = {}): GoalTaskOut {
  const n = over.n ?? ++counter;
  const { n: _n, ...rest } = over;
  return {
    id: uuid(n),
    goal_ref: null,
    title: `مهمة ${n}`,
    due_day: null,
    done_at: null,
    position: n,
    archived: false,
    note: null,
    ...rest,
  };
}

let eventCounter = 0;

/** An event of the outbox, a second after the one before it (noon Riyadh on 2026-12-01), or at `at`. */
export function event(type: OutboxEvent['type'], payload: Record<string, unknown>, at?: string): OutboxEvent {
  eventCounter += 1;
  const stamp = at ?? new Date(Date.UTC(2026, 11, 1, 9, 0, eventCounter)).toISOString();
  return { id: `01900000-0000-7000-8000-${String(eventCounter).padStart(12, '0')}`, type, payload, occurred_at: stamp, tz: 'Asia/Riyadh' };
}

export const tick = (id: string, done: boolean, at?: string): OutboxEvent => event('goal_task_set', { task_id: id, done }, at);

export const saved = (id: string, over: Record<string, unknown> = {}, at?: string): OutboxEvent =>
  event(
    'task_saved',
    { task_id: id, title: 'مهمة', goal_ref: null, due_day: null, note: null, done: false, archived: false, ...over },
    at,
  );

export { uuid };
