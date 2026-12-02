// The sections a scope is drawn in. A row ticked in place keeps its section and its place until the scope,
// the grouping or the filter changes (`snap` holds the task as it was drawn).

import { fromOrdinal, toOrdinal } from '../domain/days';
import type { Day } from '../domain/types';
import { fmt } from '../lib/format';
import { byDoneAt, byDue, doneDayOf } from './buckets';
import type { Scope, TaskItem } from './types';
import { dayWithHijri, fullDay } from './words';

export interface Section {
  key: string;
  title: string;
  /** The late section: neutral hue, with its count and «نقل الكل إلى اليوم». */
  late?: boolean;
  /** The goal of a goal section (`null`: «بلا هدف»). */
  goal?: string | null;
  tasks: TaskItem[];
}

/** An upcoming task more than this many days ahead goes under «لاحقاً». */
const UPCOMING_DAYS = 7;

function keyOf(task: TaskItem, scope: Scope, today: Day): string {
  if (scope === 'today') return task.due_day !== null && task.due_day < today ? 'overdue' : 'today';
  if (scope === 'upcoming') {
    const ahead = task.due_day === null ? Infinity : toOrdinal(task.due_day) - toOrdinal(today);
    return ahead <= UPCOMING_DAYS ? (task.due_day as Day) : 'later';
  }
  if (scope === 'done') return doneDayOf(task) ?? 'older';
  return 'all';
}

function titleOf(key: string, scope: Scope, today: Day): { title: string; late?: boolean } {
  if (scope === 'today') return key === 'overdue' ? { title: 'متأخرة', late: true } : { title: `اليوم · ${dayWithHijri(today)}` };
  if (scope === 'upcoming') {
    if (key === 'later') return { title: 'لاحقاً' };
    const tomorrow = fromOrdinal(toOrdinal(today) + 1);
    return { title: key === tomorrow ? `غداً · ${dayWithHijri(key)}` : fullDay(key) };
  }
  if (scope === 'done') {
    if (key === 'older') return { title: 'قبل ذلك' };
    const back = toOrdinal(today) - toOrdinal(key);
    if (back === 0) return { title: `اليوم · ${dayWithHijri(key)}` };
    if (back === 1) return { title: `أمس · ${dayWithHijri(key)}` };
    return { title: fullDay(key) };
  }
  return { title: 'بلا موعد' };
}

const sorter = (scope: Scope) => (scope === 'done' ? byDoneAt : byDue);

/** The rows of one scope in sections. `snap`: rows kept in place after a tick, as they were. */
export function sectionsOf(scope: Scope, rows: readonly TaskItem[], snap: ReadonlyMap<string, TaskItem>, today: Day): Section[] {
  const sort = sorter(scope);
  const keyed = rows.map((t) => ({ t, s: snap.get(t.id) ?? t })).sort((a, b) => sort(a.s, b.s));
  const order: string[] = [];
  const map = new Map<string, TaskItem[]>();
  for (const { t, s } of keyed) {
    const key = keyOf(s, scope, today);
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key)?.push(t);
  }
  if (scope === 'upcoming') order.sort((a, b) => (a === 'later' ? 1 : b === 'later' ? -1 : a.localeCompare(b)));
  return order.map((key) => ({ key, ...titleOf(key, scope, today), tasks: map.get(key) ?? [] }));
}

/** «تجميع بالهدف»: a section per goal (in the order of `goals`), «بلا هدف» last; within one, by date. */
export function goalSections(
  scope: Scope,
  rows: readonly TaskItem[],
  snap: ReadonlyMap<string, TaskItem>,
  goals: readonly { ref: string; title: string }[],
): Section[] {
  const sort = sorter(scope);
  const keyed = rows.map((t) => ({ t, s: snap.get(t.id) ?? t })).sort((a, b) => sort(a.s, b.s));
  const map = new Map<string, TaskItem[]>();
  for (const { t } of keyed) map.set(t.goal_ref ?? '', [...(map.get(t.goal_ref ?? '') ?? []), t]);
  const index = (ref: string): number => {
    if (ref === '') return Number.MAX_SAFE_INTEGER;
    const at = goals.findIndex((g) => g.ref === ref);
    return at === -1 ? Number.MAX_SAFE_INTEGER - 1 : at;
  };
  return [...map.keys()]
    .sort((a, b) => index(a) - index(b))
    .map((ref) => ({
      key: ref === '' ? 'free' : ref,
      title: ref === '' ? 'بلا هدف' : (goals.find((g) => g.ref === ref)?.title ?? 'هدف غير معروف'),
      goal: ref === '' ? null : ref,
      tasks: map.get(ref) ?? [],
    }));
}

/** «5 مهام» for a section header. */
export const sectionCount = (n: number): string => fmt.count(n, 'task');
