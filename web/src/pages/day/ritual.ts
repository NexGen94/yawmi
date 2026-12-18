// The planning step of the morning (V2-P5, note 2ج): one list to choose from, the late tasks first, then
// those due today, and «بدء اليوم». What was chosen and whether the day was started is this person's, on
// this device, for one day: kept under one key that names its day, written only for the person it was read
// for (scopeTicket), and forgotten on a change of person.

import { useEffect, useState } from 'preact/hooks';

import { onPersonChange } from '../../sync/scope';
import { byDue } from '../../tasks/buckets';
import type { TaskItem } from '../../tasks/types';
import { kvGet, kvSetFor, scopeTicket, ticketHolds, type ScopeTicket } from '../../data/cache';
import type { Day } from '../../domain/types';
import { LIMITS } from './limits';

export interface PlanItem {
  task: TaskItem;
  late: boolean;
}

export interface RitualState {
  day: Day;
  started: boolean;
  /** The ids chosen; null until the person changes the choice (then the tasks due today are chosen). */
  picked: string[] | null;
  /** How many chosen tasks went into the free priority slots when the day was started. */
  adopted: number;
}

const KEY = 'day/ritual';

export const freshRitual = (day: Day): RitualState => ({ day, started: false, picked: null, adopted: 0 });

/** The open tasks of the day: the late ones (oldest first), then those due on it. */
export function planItems(tasks: readonly TaskItem[], day: Day): PlanItem[] {
  const open = tasks.filter((t) => !t.done && !t.archived && t.due_day !== null && t.due_day <= day).sort(byDue);
  return [...open.filter((t) => (t.due_day as Day) < day), ...open.filter((t) => t.due_day === day)].map((task) => ({
    task,
    late: task.due_day !== day,
  }));
}

/** The items chosen: those picked, in the order of the list; before any change, those due today. */
export function chosenItems(picked: readonly string[] | null, items: readonly PlanItem[]): PlanItem[] {
  if (picked === null) return items.filter((i) => !i.late);
  return items.filter((i) => picked.includes(i.task.id));
}

/** A task title as a priority: trimmed and cut to the priority's length, by characters (the server counts
 *  characters, and a longer title would make it refuse the whole morning). */
export function priorityTitle(title: string): string {
  return [...title.trim()].slice(0, LIMITS.title).join('').trim();
}

const isRitual = (v: unknown): v is RitualState => {
  const s = v as Partial<RitualState> | undefined;
  return (
    typeof s?.day === 'string' &&
    typeof s.started === 'boolean' &&
    typeof s.adopted === 'number' &&
    (s.picked === null || (Array.isArray(s.picked) && s.picked.every((id) => typeof id === 'string')))
  );
};

/** The step as this device remembers it for `day`, or a fresh one (another day, another person, nothing). */
export async function readRitual(day: Day): Promise<RitualState | null> {
  const ticket = scopeTicket();
  const saved = await kvGet<unknown>(KEY).catch(() => undefined);
  if (!ticketHolds(ticket)) return null;
  return isRitual(saved) && saved.day === day ? saved : freshRitual(day);
}

/** Remembers the step, for the person of `ticket` only. */
export function saveRitual(state: RitualState, ticket: ScopeTicket): Promise<boolean> {
  return kvSetFor(KEY, state, ticket).catch(() => false);
}

/** The tasks the morning picked on `day` (null: none picked by hand), for the evening to know which open task
 *  a priority came from (S2). Forgotten on a change of person. */
export function useRitualPicked(day: Day): string[] | null {
  const [picked, setPicked] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void readRitual(day).then((saved) => {
      if (live) setPicked(saved?.picked ?? null);
    });
    const off = onPersonChange(() => setPicked(null));
    return () => {
      live = false;
      off();
    };
  }, [day]);
  return picked;
}
