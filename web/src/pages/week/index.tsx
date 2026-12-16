// «هذا الأسبوع» (D-158 م3): the person's week in one page. The seven days from the week start they
// chose, each with its share of habits done and its tasks; the tasks by day with a quick add; the habits
// habit by day; the running goals and their milestones due this week. Prev/next move `?start=`.
//
// Three readings, each with its own state, so one that fails leaves the others on screen: the calendar
// (habits, shared with /calendar and its saved copy), the task list (with its outbox overlay, so a task
// added here shows at once), and the goals. No new server route.

import { useLocation } from 'preact-iso';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { useGoals } from '../../goals/data';
import { useToday } from '../../lib/use-today';
import { useCalendar } from '../../settings/calendar';
import { onPersonChange } from '../../sync/scope';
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
import { QuickAdd, WeekTaskList } from './WeekTasks';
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
        <p class="week-period" aria-live="polite">
          {period}
        </p>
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

  // What is not known (loading, a failure, offline with no saved copy) is «…» on the strip, never «none».
  const habitsKnown = calendar.state === 'ready' || (calendar.state === 'offline' && calendar.stale);
  const tasksKnown = tasks.state === 'ready' || ((tasks.state === 'offline' || tasks.state === 'error') && tasks.stale);

  const stats = dayStats(days, calendar.items, tasks.items, today);
  const grouped = weekTasks(tasks.items, days, today);
  const rows = habitGrid(calendar.items, days, today);
  const goalWeek = goals.data === undefined ? undefined : weekGoals(goals.data, days);

  const [note, setNote] = useState('');
  // Another person on this device starts with no note and an empty add (its draft is thrown away).
  const [person, setPerson] = useState(0);
  useEffect(
    () =>
      onPersonChange(() => {
        setNote('');
        setPerson((n) => n + 1);
      }),
    [],
  );
  const go = (next: string): void => location.route(weekAddress(next, today, weekStart), true);

  const onAdd = async (task: { title: string; due_day: string }): Promise<boolean> => {
    try {
      await tasks.add({ title: task.title, due_day: task.due_day, goal_ref: null, note: null });
      setNote(added(task.due_day, task.title));
      return true;
    } catch {
      // said under the field, where it was typed (WeekTasks), and the title is kept
      setNote('');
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
        {/* what the last add or tick did, said on the page and to a screen reader; kept in the tree while
            empty so a live region exists before its first message */}
        <p class="week-note" role="status">
          {note}
        </p>
      </div>

      <DayStrip stats={stats} habitsKnown={habitsKnown} tasksKnown={tasksKnown} />

      <div class="week-grid">
        <Card title={TASKS} class="week-card week-card-tasks">
          {/* the add sits outside the list's frame: it works while the list cannot be read (the outbox takes it) */}
          <QuickAdd key={`${person}:${first}`} days={days} addOn={addDay(days, today)} onAdd={onAdd} />
          <StateFrame state={tasks.state} stale={tasks.stale} cachedAt={tasks.cachedAt} onRetry={tasks.reload} skeleton={lines(4)} emptyText={TASKS_EMPTY}>
            <WeekTaskList grouped={grouped} today={today} onTick={onTick} />
          </StateFrame>
        </Card>

        <Card title={HABITS} class="week-card week-card-habits">
          <StateFrame state={calendar.state} stale={calendar.stale} onRetry={calendar.reload} skeleton={lines(3)} empty={rows.length === 0} emptyText={HABITS_EMPTY}>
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
