import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { mayAct, type ScopeTicket, scopeFetch, scopeTicket, ticketHolds } from '../../data/cache';
import { EditError, FAILED_MESSAGE, type HabitLink, linkHabit, linkOfHabit, OFFLINE_NOTE } from '../../goals/edits';
import type { GoalTarget } from '../../goals/target';
import type { GoalsOut } from '../../goals/types';
import type { GoalTasks } from '../../goals/tasks';
import type { HabitTodayItem } from '../../habits/useHabitsToday';
import { onPersonChange, scopeHeld } from '../../sync/scope';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog } from '../../ui/Dialog';
import { Segmented } from '../../ui/Segmented';
import { type LinkedHabit, LinkedHabits } from './LinkedHabits';
import { MenuButton } from './MenuButton';
import { TaskList } from './TaskList';

type Tab = 'all' | 'habits' | 'tasks';
const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'all', label: 'الكل' },
  { value: 'habits', label: 'عادات' },
  { value: 'tasks', label: 'مهام' },
];

const OUTCOME_CODE = /^G-[0-9a-f]{8}$/;

/** How a habit is tied to this goal (`PATCH /v1/habits/{code}`): a card or a milestone by `goal_ref`, a big goal by
 *  its `outcome` code, and the other field cleared (a move). `null` when the goal cannot take a habit this way. */
export function linkOf(target: GoalTarget): HabitLink | null {
  if (target.kind === 'outcome') return OUTCOME_CODE.test(target.outcome.code) ? { outcome: target.outcome.code, goal_ref: null } : null;
  return { goal_ref: target.ref, outcome: null };
}

/** The name of the goal a habit is tied to now (`link`), read from the plan; `undefined` under no goal. A goal the
 *  plan does not hold (closed, or of another source) is still a goal: «هدف آخر». */
export function goalNameOf(plan: GoalsOut | undefined, link: HabitLink): string | undefined {
  if (link.goal_ref !== null) {
    const ref = link.goal_ref;
    return plan?.cards.find((c) => c.page_id === ref)?.title ?? plan?.milestones.find((m) => m.page_id === ref)?.title ?? plan?.outcomes.find((o) => o.code === ref)?.title ?? 'هدف آخر';
  }
  if (link.outcome !== null) {
    const code = link.outcome;
    return plan?.outcomes.find((o) => o.code === code)?.title ?? 'هدف آخر';
  }
  return undefined;
}

/** A habit just linked here: what the page says about it, and what «تراجع» puts back. */
export interface LinkedChange {
  code: string;
  title: string;
  /** It was under another goal and left it. */
  moved: boolean;
  previous: HabitLink;
  /** The link this page set: «تراجع» goes back only while the habit still has it. */
  set: HabitLink;
  /** The person the link was made for, taken when its dialog opened (SEC-7): «تراجع» sends nothing for anyone else. */
  ticket: ScopeTicket;
}

/** The habits that can be linked here: the person's own (never a system habit), in force, and not already under this
 *  goal. */
export function linkable(target: GoalTarget, items: readonly HabitTodayItem[]): HabitTodayItem[] {
  return items.filter(({ habit }) => {
    if (habit.system || !habit.active) return false;
    if (target.kind === 'outcome') return habit.outcome !== target.outcome.code;
    return habit.goal_ref !== target.ref;
  });
}

export interface UnderGoalProps {
  target: GoalTarget;
  linked: LinkedHabit[];
  items: HabitTodayItem[];
  tasks: GoalTasks;
  /** The plan, for the name of the goal a habit would leave («تُنقل من …»). */
  plan: GoalsOut | undefined;
  online: boolean;
  /** The habit editor on a draft for this goal; none: the goal cannot start one. */
  newHabitHref: string | undefined;
  onTick(code: string): void;
  onAdd(code: string, step: number): void;
  /** A habit was linked (or moved here): the plan and the habits are read again. */
  onLinked(change: LinkedChange): Promise<void> | void;
}

/** «تحت هذا الهدف» (3.7, A7-87..90): the habits and the tasks of a goal in one place, a switch between all, habits
 *  and tasks, and «إضافة»: link a habit that exists, start a new habit that comes back here, or a new task. */
export function UnderGoal({ target, linked, items, tasks, plan, online, newHabitHref, onTick, onAdd, onLinked }: UnderGoalProps) {
  const [tab, setTab] = useState<Tab>('all');
  const [linking, setLinking] = useState(false);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // the person the dialog was opened for: the habits it offers are theirs, and so is the link it sends (SEC-7)
  const linkTicket = useRef<ScopeTicket | null>(null);
  const box = useRef<HTMLElement>(null);
  const name = useId();
  // A change of person: the dialog lists the previous person's habits, so it goes, unless the page is held (it keeps
  // what was picked, and says its link failed, until it is reloaded). `held` is set just after the listeners run, so
  // it is read a microtask later.
  useEffect(
    () =>
      onPersonChange(() => {
        queueMicrotask(() => {
          if (!scopeHeld()) setLinking(false);
        });
      }),
    [],
  );
  const link = linkOf(target);
  const candidates = linkable(target, items);
  const back = `/goals/${encodeURIComponent(target.ref)}`;
  const freshHref = newHabitHref === undefined ? undefined : `${newHabitHref}${newHabitHref.includes('?') ? '&' : '?'}return=${encodeURIComponent(back)}`;

  const newTask = (): void => {
    if (tab === 'habits') setTab('all');
    // after the switch has drawn the tasks: the title field of a new task takes the focus
    requestAnimationFrame(() => box.current?.querySelector<HTMLInputElement>('.task-add input')?.focus());
  };
  const save = async (): Promise<void> => {
    if (link === null || chosen === '' || busy) return;
    const ticket = linkTicket.current;
    // the page belongs to a person no longer in force here (another tab changed it): the dialog stays with what was
    // picked, and says the link was not made, as any edit there does
    if (!mayAct()) {
      setError(FAILED_MESSAGE);
      return;
    }
    // a change of person in this tab since the dialog opened: the habit picked is the previous person's
    if (ticket === null || !ticketHolds(ticket)) {
      setLinking(false);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const habit = candidates.find((c) => c.habit.code === chosen)?.habit;
      const previous = habit === undefined ? { goal_ref: null, outcome: null } : linkOfHabit(habit);
      await linkHabit(chosen, link, scopeFetch());
      setLinking(false);
      if (!ticketHolds(ticket)) return;
      await onLinked({ code: chosen, title: habit?.title_ar ?? '', moved: goalNameOf(plan, previous) !== undefined, previous, set: link, ticket });
    } catch (failure: unknown) {
      // a reply after a change of person: the page is the next person's, and is told nothing of it
      if (!ticketHolds(ticket)) return;
      setError(failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE);
    } finally {
      setBusy(false);
    }
  };

  const menu = [
    ...(link === null
      ? []
      : [
          {
            key: 'link',
            label: 'ربط عادة قائمة',
            dialog: true,
            onPick: () => {
              linkTicket.current = scopeTicket();
              setChosen('');
              setError('');
              setLinking(true);
            },
          },
        ]),
    ...(freshHref === undefined ? [] : [{ key: 'habit', label: 'عادة جديدة', href: freshHref }]),
    { key: 'task', label: 'مهمة جديدة', onPick: newTask },
  ];

  return (
    <section ref={box} class="under-goal" aria-label="تحت هذا الهدف">
      <div class="under-goal-head">
        <p class="under-goal-title" aria-hidden="true">
          تحت هذا الهدف
        </p>
        <Segmented label="عرض ما تحت الهدف" tabEach options={TABS} value={tab} onChange={(value) => setTab(value as Tab)} />
        <MenuButton label="إضافة" items={menu} />
      </div>
      {tab !== 'tasks' && (
        <Card title="العادات المرتبطة">
          <LinkedHabits habits={linked} items={items} newHabitHref={newHabitHref} onTick={onTick} onAdd={onAdd} />
        </Card>
      )}
      {tab !== 'habits' && (
        <Card title="المهام">
          <TaskList tasks={tasks} online={online} />
        </Card>
      )}
      <Dialog
        open={linking}
        title="ربط عادة قائمة"
        onClose={() => setLinking(false)}
        actions={
          <>
            <Button variant="primary" disabled={busy || chosen === '' || !online} onClick={() => void save()}>
              ربط
            </Button>
            <Button onClick={() => setLinking(false)} disabled={busy}>
              إلغاء
            </Button>
          </>
        }
      >
        {candidates.length === 0 ? (
          <p class="under-goal-none">لا عادة قائمة يمكن ربطها بهذا الهدف.</p>
        ) : (
          <fieldset class="under-goal-pick">
            <legend class="visually-hidden">العادة</legend>
            {candidates.map(({ habit }) => {
              // a habit under another goal leaves it: said before the link is confirmed
              const from = goalNameOf(plan, linkOfHabit(habit));
              return (
                <label key={habit.code} class="under-goal-option">
                  {/* a name of its own: each habit is a Tab stop and Space chooses it (D-171, no arrow needed);
                      only the chosen one is checked, and the fieldset still groups them */}
                  <input type="radio" name={`${name}-${habit.code}`} value={habit.code} checked={chosen === habit.code} onChange={() => setChosen(habit.code)} />
                  <span class="under-goal-option-text">
                    <bdi>{habit.title_ar}</bdi>
                    {from !== undefined && (
                      <span class="under-goal-from">
                        {' '}
                        تُنقل من <bdi>{from}</bdi>
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
        {!online && <p class="new-goal-note">{OFFLINE_NOTE}</p>}
        {error !== '' && (
          <p class="new-goal-error" role="alert">
            {error}
          </p>
        )}
      </Dialog>
    </section>
  );
}
