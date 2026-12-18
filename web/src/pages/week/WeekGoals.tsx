import { ProgressBar } from '../../charts/ProgressBar';
import type { MilestoneFull } from '../../goals/types';
import type { WeekGoals as Goals } from '../../week/model';
import { dayTitle, GOAL_LATE, MILESTONE_DONE, NO_MILESTONE, OTHER_MILESTONES } from '../../week/words';

function Milestones({ items }: { items: readonly MilestoneFull[] }) {
  return (
    <ul class="wk-milestones">
      {items.map((m) => (
        <li key={m.page_id} class="wk-milestone" data-done={m.done ? 'true' : undefined}>
          <span class="wk-milestone-mark" aria-hidden="true" />
          <span class="wk-milestone-text">
            <bdi>{m.title}</bdi>
            <span class="wk-milestone-day">
              {m.due_date === null ? '' : dayTitle(m.due_date)}
              {m.done ? ` · ${MILESTONE_DONE}` : ''}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Every running goal and its milestones due this week (V3-06: no cap, so no milestone due is cut off);
 *  a goal with none says so in one quiet line. The page shows its own empty state when there is neither. */
export function WeekGoals({ goals }: { goals: Goals }) {
  const shown = goals.goals;
  return (
    <>
      <ul class="wk-goals">
        {shown.map((goal) => (
          <li key={goal.code} class="wk-goal">
            <a class="wk-goal-title" href={`/goals/${encodeURIComponent(goal.code)}`}>
              <bdi>{goal.title}</bdi>
            </a>
            {goal.late && <p class="wk-quiet wk-goal-late">{GOAL_LATE}</p>}
            {goal.completion !== null && <ProgressBar value={goal.completion} label={`محطات «${goal.title}» المنجزة`} />}
            {goal.milestones.length > 0 ? <Milestones items={goal.milestones} /> : <p class="wk-quiet">{NO_MILESTONE}</p>}
          </li>
        ))}
      </ul>
      {goals.others.length > 0 && (
        <div class="wk-goal">
          <h3 class="wk-goal-title">{OTHER_MILESTONES}</h3>
          <Milestones items={goals.others} />
        </div>
      )}
    </>
  );
}
