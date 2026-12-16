import { useId } from 'preact/hooks';

import { toOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';
import { fmt } from '../../lib/format';
import { doneDayOf } from '../../tasks/buckets';
import type { TaskItem } from '../../tasks/types';
import { Card } from '../../ui/Card';

/** The days «أُنجزت في 7 أيام» covers, today included. */
const WEEK_DAYS = 7;

export interface TaskSummary {
  open: number;
  late: number;
  doneToday: number;
  doneWeek: number;
}

/** The four numbers of «ملخص», over the whole list (the goal filter does not narrow them). */
export function summarise(tasks: readonly TaskItem[], today: Day): TaskSummary {
  const out: TaskSummary = { open: 0, late: 0, doneToday: 0, doneWeek: 0 };
  const now = toOrdinal(today);
  for (const t of tasks) {
    if (t.archived) continue;
    if (!t.done) {
      out.open += 1;
      if (t.due_day !== null && t.due_day < today) out.late += 1;
      continue;
    }
    const day = doneDayOf(t);
    if (day === null) continue;
    const ago = now - toOrdinal(day);
    if (ago === 0) out.doneToday += 1;
    if (ago >= 0 && ago < WEEK_DAYS) out.doneWeek += 1;
  }
  return out;
}

export interface GoalFacetOption {
  /** A goal's ref, `free` for the tasks of no goal, or `''` for all of them. */
  value: string;
  label: string;
  count: number;
}

/** «كل الأهداف», then each goal that has an open task (in the order of the plan, then of the list), then «بلا هدف». The
 *  chosen goal stays listed when it has no open task left, so the choice is always on screen. */
export function goalFacet(
  tasks: readonly TaskItem[],
  planOrder: readonly string[],
  nameOf: (ref: string) => string | null,
  chosen: string | undefined,
): GoalFacetOption[] {
  const open = tasks.filter((t) => !t.done && !t.archived);
  const counts = new Map<string, number>();
  let free = 0;
  for (const t of open) {
    if (t.goal_ref === null) free += 1;
    else counts.set(t.goal_ref, (counts.get(t.goal_ref) ?? 0) + 1);
  }
  if (chosen !== undefined && chosen !== 'free' && !counts.has(chosen)) counts.set(chosen, 0);
  const rank = new Map(planOrder.map((ref, i) => [ref, i]));
  const refs = [...counts.keys()].sort((a, b) => (rank.get(a) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b) ?? Number.MAX_SAFE_INTEGER));
  const goals: GoalFacetOption[] = [];
  for (const ref of refs) {
    const label = nameOf(ref);
    if (label !== null) goals.push({ value: ref, label, count: counts.get(ref) ?? 0 });
  }
  return [{ value: '', label: 'كل الأهداف', count: open.length }, ...goals, { value: 'free', label: 'بلا هدف', count: free }];
}

export interface TasksAsideProps {
  summary: TaskSummary;
  facet: GoalFacetOption[];
  /** The goal in `?goal=`, or undefined for all. */
  chosen: string | undefined;
  onChoose(goal: string | null): void;
}

/** The side column of `/tasks`: «ملخص» and «الأهداف» (3.5). On a phone it falls under the list. */
export function TasksAside({ summary, facet, chosen, onChoose }: TasksAsideProps) {
  const name = useId();
  const rows: [string, number][] = [
    ['مفتوحة', summary.open],
    ['متأخرة', summary.late],
    ['أُنجزت اليوم', summary.doneToday],
    ['أُنجزت في 7 أيام', summary.doneWeek],
  ];
  return (
    <aside class="tasks-aside" aria-label="ملخص المهام وترشيحها">
      <Card title="ملخص" class="tasks-side-card">
        <dl class="tasks-kv">
          {rows.map(([term, value]) => (
            <div key={term} class="tasks-kv-item">
              <dt>{term}</dt>
              <dd>{fmt.num(value)}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card title="الأهداف" class="tasks-side-card">
        <fieldset class="tasks-facet">
          <legend class="visually-hidden">ترشيح المهام بالهدف</legend>
          {facet.map((o) => (
            <label key={o.value === '' ? 'all' : o.value} class="tasks-facet-option">
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={(chosen ?? '') === o.value}
                onChange={() => onChoose(o.value === '' ? null : o.value)}
              />
              <bdi class="tasks-facet-name">{o.label}</bdi>
              <span class="tasks-facet-count">{fmt.num(o.count)}</span>
            </label>
          ))}
        </fieldset>
      </Card>
    </aside>
  );
}
