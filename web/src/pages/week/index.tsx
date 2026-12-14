// «هذا الأسبوع» (D-158 م3): the person's week in one page. The seven days from the week start they
// chose, each with its share of habits done and its tasks; the tasks by day with a quick add; the habits
// habit by day; the running goals and their milestones due this week. Prev/next move `?start=`.
//
// Three readings, each with its own state, so one that fails leaves the others on screen: the calendar
// (habits, shared with /calendar and its saved copy), the task list (with its outbox overlay, so a task
// added here shows at once), and the goals. No new server route.

import { useLocation } from 'preact-iso';
import { useMemo, useRef, useState } from 'preact/hooks';

import { useGoals } from '../../goals/data';
import { useToday } from '../../lib/use-today';
import { useCalendar } from '../../settings/calendar';
import type { TaskItem } from '../../tasks/types';
import { useTasks } from '../../tasks/useTasks';
import { SAVE_FAILED } from '../../tasks/words';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { addDay, dayStats, habitGrid, stepWeek, weekAddress, weekDaysFrom, weekFirst, weekGoals, weekTasks } from '../../week/model';
import {
  added,
  BACK,
  GOALS,
  GOALS_EMPTY,
  GOALS_LINK,
  HABITS_EMPTY,
  HABITS,
  NAV_LABEL,
  NEXT,
  periodLabel,
  PREV,
  TASKS,
  TASKS_EMPTY,
  ticked,
  TITLE,
} from '../../week/words';
import { useCalendarItems } from '../calendar/data';
import { weekSpan } from '../calendar/model';
import { DayStrip } from './DayStrip';
import { HabitGrid } from './HabitGrid';
import { WeekGoals } from './WeekGoals';
import { WeekTasks } from './WeekTasks';
import './week.css';

function Chevron() {
  return (
    <svg class="week-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" />
    </svg>
  );
}

/** Previous, the period, next; and «هذا الأسبوع» when another week is shown. The earlier week sits at
 *  the start of the row (the right in Arabic), as the days do in the strip. */
function WeekNav({ period, current, onStep, onBack }: { period: string; current: boolean; onStep(d: 1 | -1): void; onBack(): void }) {
  return (
    <div class="week-bar">
      <div class="week-nav" role="group" aria-label={NAV_LABEL}>
        <button type="button" class="icon-btn week-step" aria-label={PREV} onClick={() => onStep(-1)}>
          <Chevron />
        </button>
        <p class="week-period">{period}</p>
        <button type="button" class="icon-btn week-step week-step-next" aria-label={NEXT} onClick={() => onStep(1)}>
          <Chevron />
        </button>
        {!current && (
          <button type="button" class="chip week-back" onClick={onBack}>
            {BACK}
          </button>
        )}
      </div>
    </div>
  );
}

const lines = (n: number) => (
  <div class="week-skeleton">
    {Array.from({ length: n }, (_, i) => (
      <Skeleton key={i} />
    ))}
  </div>
);

export default function WeekPage() {
  const location = useLocation();
  const today = useToday();
  const { weekStart } = useCalendar();

  const first = weekFirst(location.query?.start, today, weekStart);
  const days = useMemo(() => weekDaysFrom(first), [first]);
  const span = useMemo(() => weekSpan(first, weekStart), [first, weekStart]);
  const current = days.includes(today);

  const calendar = useCalendarItems(span);
  const tasks = useTasks();
  const goals = useGoals();

  // Once the habits have come, the next week's wait keeps the frame (the strip and grid stay drawn).
  const arrived = useRef(false);
  if (calendar.state !== 'loading') arrived.current = true;
  const habitsFrame = calendar.state === 'loading' && arrived.current ? 'ready' : calendar.state;
  // the strip shows no habit share before the first answer, nor after a failure with nothing to show
  const habitsKnown = arrived.current && calendar.state !== 'error';

  const stats = dayStats(days, calendar.items, tasks.items, today);
  const grouped = weekTasks(tasks.items, days, today);
  const rows = habitGrid(calendar.items, days, today);
  const goalWeek = goals.data === undefined ? undefined : weekGoals(goals.data, days);

  const [note, setNote] = useState('');
  const go = (next: string): void => location.route(weekAddress(next, today, weekStart), true);

  const onAdd = async (task: { title: string; due_day: string }): Promise<boolean> => {
    try {
      await tasks.add({ title: task.title, due_day: task.due_day, goal_ref: null, note: null });
      setNote(added(task.due_day, task.title));
      return true;
    } catch {
      setNote(SAVE_FAILED);
      return false;
    }
  };
  const onTick = (task: TaskItem): void => {
    const done = !task.done;
    tasks.tick(task, done).then(
      () => setNote(ticked(done, task.title)),
      () => setNote(SAVE_FAILED),
    );
  };

  return (
    <div class="week-page">
      <div class="week-head">
        <h1>{TITLE}</h1>
        <WeekNav
          period={periodLabel(days[0] ?? first, days[6] ?? first)}
          current={current}
          onStep={(d) => go(stepWeek(first, d))}
          onBack={() => go(weekFirst(undefined, today, weekStart))}
        />
      </div>

      <DayStrip stats={stats} habitsKnown={habitsKnown} />

      <p class="visually-hidden" role="status">
        {note}
      </p>

      <div class="week-grid">
        <Card title={TASKS} class="week-card week-card-tasks">
          <StateFrame state={tasks.state} stale={tasks.stale} onRetry={tasks.reload} skeleton={lines(4)} emptyText={TASKS_EMPTY}>
            <WeekTasks days={days} grouped={grouped} today={today} addOn={addDay(days, today)} onAdd={onAdd} onTick={onTick} />
          </StateFrame>
        </Card>

        <Card title={HABITS} class="week-card week-card-habits">
          <StateFrame state={habitsFrame} stale={calendar.stale} onRetry={calendar.reload} skeleton={lines(3)} empty={rows.length === 0} emptyText={HABITS_EMPTY}>
            <HabitGrid days={days} rows={rows} today={today} />
          </StateFrame>
        </Card>

        <Card title={GOALS} class="week-card week-card-goals">
          <StateFrame
            state={goals.state}
            stale={goals.stale}
            onRetry={goals.reload}
            skeleton={lines(3)}
            empty={goalWeek === undefined || (goalWeek.goals.length === 0 && goalWeek.others.length === 0)}
            emptyText={GOALS_EMPTY}
            emptyAction={
              <a class="week-link" href="/goals">
                {GOALS_LINK}
              </a>
            }
          >
            {goalWeek !== undefined && <WeekGoals goals={goalWeek} />}
          </StateFrame>
        </Card>
      </div>
    </div>
  );
}
