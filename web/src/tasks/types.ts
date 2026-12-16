// The task as the tasks page holds it: the server's row (`GET /v1/tasks`) with the outbox laid over it.

import type { Day } from '../domain/types';

export interface TaskItem {
  id: string;
  title: string;
  due_day: Day | null;
  goal_ref: string | null;
  note: string | null;
  /** The time of the day it is due (`HH:MM`, the person's zone), only with a day (V2-P10). */
  due_time?: string | null;
  /** The alerts before it, in minutes (at most two, distinct), only with a day. */
  alert_minutes?: readonly number[];
  done: boolean;
  /** The instant it was done: the server's, or the time of the queued tick. Null while open. */
  done_at: string | null;
  archived: boolean;
  position: number;
  /** A change of this task is still in the outbox («بانتظار الإرسال»). */
  pending: boolean;
  /** A `task_saved` of this task is still in the outbox (a tick must then travel in a `task_saved` too). */
  pendingSave: boolean;
}

/** The whole state a `task_saved` carries: nothing left out, so a save never unticks or unarchives. */
export interface TaskState {
  id: string;
  title: string;
  due_day: Day | null;
  goal_ref: string | null;
  note: string | null;
  /** Carried whenever known, so a save keeps (or clears) them; left out, the server keeps what it has. */
  due_time?: string | null;
  alert_minutes?: readonly number[];
  done: boolean;
  archived: boolean;
}

/** The fields of a task that does not exist yet. */
export interface NewTask {
  title: string;
  due_day: Day | null;
  goal_ref: string | null;
  note: string | null;
  due_time?: string | null;
  alert_minutes?: readonly number[];
}

export type Scope = 'today' | 'upcoming' | 'nodate' | 'done';
