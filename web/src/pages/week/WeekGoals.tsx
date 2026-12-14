import { ProgressBar } from '../../charts/ProgressBar';
import type { MilestoneFull } from '../../goals/types';
import type { WeekGoals as Goals } from '../../week/model';
import { dayTitle, GOAL_LATE, MILESTONE_DONE, moreGoals, NO_MILESTONE, OTHER_MILESTONES } from '../../week/words';

/** The goals shown at most; the rest are counted, with a link to the goals page. */
export const GOALS_SHOWN = 6;

function Milestones({ items }: { items: readonly MilestoneFull[] }) {
  return (
    <ul class="week-milestones">
      {items.map((m) => (
        <li key={m.page_id} class="week-milestone" data-done={m.done ? 'true' : undefined}>
          <span class="week-milestone-mark" aria-hidden="true" />
          <span class="week-milestone-text">
            <bdi>{m.title}</bdi>
            <span class="week-milestone-day">
              {m.due_date === null ? '' : dayTitle(m.due_date)}
              {m.done ? ` · ${MILESTONE_DONE}` : ''}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The running goals and their milestones due this week; a goal with none says so in one quiet line.
 *  The page shows its own empty state when there is neither. */
export function WeekGoals({ goals }: { goals: Goals }) {
  const shown = goals.goals.slice(0, GOALS_SHOWN);
  const hidden = goals.goals.length - shown.length;
  return (
    <>
      <ul class="week-goals">
        {shown.map((goal) => (
          <li key={goal.code} class="week-goal">
            <a class="week-goal-title" href={`/goals/${encodeURIComponent(goal.code)}`}>
              <bdi>{goal.title}</bdi>
            </a>
            {goal.late && <p class="week-quiet week-goal-late">{GOAL_LATE}</p>}
            {goal.completion !== null && <ProgressBar value={goal.completion} label={`محطات «${goal.title}» المنجزة`} />}
            {goal.milestones.length > 0 ? <Milestones items={goal.milestones} /> : <p class="week-quiet">{NO_MILESTONE}</p>}
          </li>
        ))}
      </ul>
      {goals.others.length > 0 && (
        <div class="week-goal">
          <h3 class="week-goal-title">{OTHER_MILESTONES}</h3>
          <Milestones items={goals.others} />
        </div>
      )}
      {hidden > 0 && (
        <a class="week-link" href="/goals">
          {moreGoals(hidden)}
        </a>
      )}
    </>
  );
}
