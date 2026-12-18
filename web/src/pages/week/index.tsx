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
import { useHabitsToday } from '../../habits/useHabitsToday';
import { useToday } from '../../lib/use-today';
import { useCalendar } from '../../settings/calendar';
import { onPersonChange } from '../../sync/scope';
import type { TaskItem } from '../../tasks/types';
import { useTasks } from '../../tasks/useTasks';
import { SAVE_FAILED } from '../../tasks/words';
import { fmt } from '../../lib/format';
import type { Day } from '../../domain/types';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { addDay, dayStats, habitFigure, habitGrid, stepWeek, weekAddress, weekDaysFrom, weekFirst, weekGoals, weekTasks, withLogs } from '../../week/model';
import {
  added,
  BACK,
  figureText,
  GOALS,
  GOALS_EMPTY,
  GOALS_LINK,
  habitsShare,
  HABITS_EMPTY,
  HABITS,
  HINT,
  HINT_CLOSE,
  HINT_LINK,
  NAV_LABEL,
  NEXT,
  periodLabel,
  PREV,
  restLine,
  SUMMARY,
  TASKS,
  TASKS_EMPTY,
  ticked,
  TITLE,
  UNDO,
  UNDO_STALE,
} from '../../week/words';
import { useCalendarItems } from '../calendar/data';
import { weekSpan } from '../calendar/model';
import { weekdayName } from '../calendar/words';
import { Icon } from '../../ui/Icon';
import { x } from '../../ui/page-icons';
import { DayStrip } from './DayStrip';
import { HabitGrid } from './HabitGrid';
import { WeekGoals } from './WeekGoals';
import { QuickAdd, WeekTaskList } from './WeekTasks';
import './week.css';

function Chevron() {
  return (
    <svg class="wk-chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" />
    </svg>
  );
}

/** Previous, the period, next; and «هذا الأسبوع» when another week is shown. The earlier week sits at
 *  the start of the row (the right in Arabic), as the days do in the strip. */
function WeekNav({ period, current, onStep, onBack }: { period: string; current: boolean; onStep(d: 1 | -1): void; onBack(): void }) {
  return (
    <div class="wk-nav" role="group" aria-label={NAV_LABEL}>
      <button type="button" class="icon-btn wk-step" aria-label={PREV} onClick={() => onStep(-1)}>
        <Chevron />
      </button>
      <p class="wk-period" aria-live="polite">
        {period}
      </p>
      <button type="button" class="icon-btn wk-step wk-step-next" aria-label={NEXT} onClick={() => onStep(1)}>
        <Chevron />
      </button>
      {!current && (
        <button type="button" class="chip wk-back" onClick={onBack}>
          {BACK}
        </button>
      )}
    </div>
  );
}

const fmtCount = (done: number, due: number): string => `${fmt.num(done)} من ${fmt.num(due)}`;

const HINT_KEY = 'yawmi:week-hint-closed';

/** The line said once, until it is closed: the week and its rest day follow the calendar setting. */
function FirstHint() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(HINT_KEY) === null;
    } catch {
      return true;
    }
  });
  if (!open) return null;
  const close = (): void => {
    setOpen(false);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      // a device that keeps nothing shows the line again next time
    }
  };
  return (
    <p class="wk-hint">
      <span>{HINT}</span>{' '}
      <a href="/settings?section=calendar">{HINT_LINK}</a>
      <button type="button" class="icon-btn wk-hint-close" aria-label={HINT_CLOSE} onClick={close}>
        <Icon icon={x} size={16} />
      </button>
    </p>
  );
}

const lines = (n: number) => (
  <div class="wk-skeleton">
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
  // the habits and the logs of the last 62 days, with the outbox over them: the same reading as /habits,
  // so a habit's figure here is the one it shows there
  const habits = useHabitsToday('all');

  // What is not known (loading, a failure, offline with no saved copy) is «…» on the strip, never «none».
  const habitsKnown = calendar.state === 'ready' || (calendar.state === 'offline' && calendar.stale);
  const tasksKnown = tasks.state === 'ready' || ((tasks.state === 'offline' || tasks.state === 'error') && tasks.stale);

  // one source for the grid, the strip and the figures: the calendar's items with the logs (outbox
  // applied) over them, once those are read
  const items = habits.loaded ? withLogs(calendar.items, habits.logs) : calendar.items;
  const stats = dayStats(days, items, tasks.items, today, calendar.restDays);
  const grouped = weekTasks(tasks.items, days, today);
  const rows = habitGrid(items, days, today);
  const goalWeek = goals.data === undefined ? undefined : weekGoals(goals.data, days, today);
  const byCode = new Map(habits.allItems.map((i) => [i.habit.code, i.habit]));
  const figures = new Map<string, string>();
  if (habits.loaded) {
    for (const row of rows) {
      if (row.code === null) continue;
      const figure = habitFigure(row, byCode.get(row.code), habits.logs, days, today, weekStart, calendar.restDays);
      if (figure !== null) figures.set(row.code, figureText(figure));
    }
  }
  const restNames = stats.filter((s) => s.rest).map((s) => weekdayName(s.day));
  const habitsDone = stats.reduce((n, s) => n + s.habits.done, 0);
  const habitsDue = stats.reduce((n, s) => n + s.habits.due, 0);
  const tasksDone = stats.reduce((n, s) => n + s.tasks.done, 0);
  const tasksDue = stats.reduce((n, s) => n + s.tasks.due, 0);
  const share = habitsKnown ? habitsShare(habitsDone, habitsDue) : null;

  const [note, setNote] = useState('');
  // Another person on this device starts with no note and an empty add (its draft is thrown away).
  const [person, setPerson] = useState(0);
  useEffect(
    () =>
      onPersonChange(() => {
        setNote('');
        setLastTick(null);
        setPerson((n) => n + 1);
      }),
    [],
  );
  const go = (next: string): void => location.route(weekAddress(next, today, weekStart), true);

  // the last tick, offered back with «تراجع» (V3-06 review): the task as it is now, and what it was
  const [lastTick, setLastTick] = useState<{ task: TaskItem; done: boolean } | null>(null);
  const onAdd = async (task: { title: string; due_day: string }): Promise<boolean> => {
    try {
      await tasks.add({ title: task.title, due_day: task.due_day, goal_ref: null, note: null });
      // «تراجع» is for the last tick only, beside its own note
      setLastTick(null);
      setNote(added(task.due_day, task.title));
      return true;
    } catch {
      // said under the field, where it was typed (WeekTasks), and the title is kept
      setLastTick(null);
      setNote('');
      return false;
    }
  };
  const onTick = (task: TaskItem): void => {
    const done = !task.done;
    setLastTick(null);
    tasks.tick(task, done).then(
      () => {
        setNote(ticked(done, task.title));
        setLastTick({ task, done });
      },
      () => setNote(SAVE_FAILED),
    );
  };
  // «تراجع» sets «done» back, and only that, on the task as it is now (its title, note and day may have
  // changed since, on this page or another): nothing when «done» is no longer what this page set.
  const untick = (): void => {
    if (lastTick === null) return;
    const { task, done } = lastTick;
    setLastTick(null);
    const now = tasks.items.find((t) => t.id === task.id);
    if (now === undefined || now.done !== done) {
      setNote(UNDO_STALE);
      return;
    }
    tasks.tick(now, !done).then(
      () => setNote(ticked(!done, now.title)),
      () => setNote(SAVE_FAILED),
    );
  };
  const [pick, setPick] = useState<{ day: Day; n: number } | undefined>(undefined);

  return (
    <div class="wk-page">
      <div class="wk-head">
        <div class="wk-title">
          <h1>{TITLE}</h1>
          {restNames.length > 0 && <p class="wk-sub">{restLine(restNames)}</p>}
        </div>
        <WeekNav
          period={periodLabel(days[0] ?? first, days[6] ?? first)}
          current={current}
          onStep={(d) => go(stepWeek(first, d))}
          onBack={() => go(weekFirst(undefined, today, weekStart))}
        />
      </div>
      <FirstHint />
      {/* what the last add or tick did, said on the page and to a screen reader; kept in the tree while
          empty so a live region exists before its first message */}
      <div class="wk-note-row">
        <p class="wk-note" role="status">
          {note}
        </p>
        {lastTick !== null && note !== '' && (
          <Button class="wk-undo" onClick={untick}>
            {UNDO}
          </Button>
        )}
      </div>

      <section class="card wk-days-card" aria-label={SUMMARY}>
        <DayStrip stats={stats} habitsKnown={habitsKnown} tasksKnown={tasksKnown} onPick={(d) => setPick((p) => ({ day: d, n: (p?.n ?? 0) + 1 }))} />
        <p class="wk-sum-line">
          {share !== null && <span>{share}</span>}
          {tasksKnown && tasksDue > 0 && <span>{`المهام ${fmtCount(tasksDone, tasksDue)}`}</span>}
        </p>
      </section>

      <div class="wk-grid">
        <Card title={HABITS} class="wk-card wk-card-habits">
          <StateFrame state={calendar.state} stale={calendar.stale} onRetry={calendar.reload} skeleton={lines(3)} empty={rows.length === 0} emptyText={HABITS_EMPTY}>
            <div class="wk-table-frame">
              <HabitGrid days={days} rows={rows} today={today} figures={figures} />
            </div>
          </StateFrame>
        </Card>

        <div class="wk-stack">
          <Card title={TASKS} class="wk-card wk-card-tasks">
            {/* the add sits outside the list's frame: it works while the list cannot be read (the outbox takes it) */}
            <QuickAdd key={`${person}:${first}`} days={days} addOn={addDay(days, today)} onAdd={onAdd} pick={pick} />
            <StateFrame state={tasks.state} stale={tasks.stale} cachedAt={tasks.cachedAt} onRetry={tasks.reload} skeleton={lines(4)} emptyText={TASKS_EMPTY}>
              <WeekTaskList grouped={grouped} today={today} onTick={onTick} />
            </StateFrame>
          </Card>

          <Card title={GOALS} class="wk-card wk-card-goals">
            <StateFrame
              state={goals.state}
              stale={goals.stale}
              onRetry={goals.reload}
              skeleton={lines(3)}
              empty={goalWeek === undefined || (goalWeek.goals.length === 0 && goalWeek.others.length === 0)}
              emptyText={GOALS_EMPTY}
              emptyAction={
                <a class="wk-link" href="/goals">
                  {GOALS_LINK}
                </a>
              }
            >
              {goalWeek !== undefined && <WeekGoals goals={goalWeek} />}
            </StateFrame>
          </Card>
        </div>
      </div>
    </div>
  );
}
