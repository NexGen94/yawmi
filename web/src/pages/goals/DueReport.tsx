import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { mayAct, type ScopeTicket, scopeTicket, ticketHolds } from '../../data/cache';
import { toOrdinal } from '../../domain/days';
import type { Day } from '../../domain/types';
import { type DueItem, dueReport, relativeDays } from '../../goals/due';
import { CHANGED_SINCE, editLogged, EditError, FAILED_MESSAGE, NOT_UNDOABLE, OFFLINE_NOTE, undoChange } from '../../goals/edits';
import { NOTHING_DUE } from '../../goals/horizons';
import { FIRST_DAY, LAST_DAY } from '../../goals/span';
import type { GoalChangeOut, MilestoneFull, MilestonePatch } from '../../goals/types';
import { lateWord } from '../../habits/amount';
import { type HabitTodayItem, useHabitsToday } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { ScopeHeldError } from '../../sync/outbox';
import { onPersonChange, scopeHeld } from '../../sync/scope';
import { stateOf } from '../../tasks/save-task';
import type { TaskItem, TaskState } from '../../tasks/types';
import { type UseTasks, useTasks } from '../../tasks/useTasks';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Field } from '../../ui/Field';
import { Toast } from '../../ui/Toast';

/** How many coming milestones are listed; the late ones are always all listed. */
export const UPCOMING_SHOWN = 12;

/** What the page says after a change of a row, and the «تراجع» that gives it back. */
interface Note {
  message: string;
  subject?: string;
  undo?: () => void;
}

/** A row whose date is being moved: its name, its date now, and how the new one is saved. */
/** The row of the report a dialog was opened from: a milestone's (`due`) or a task's (`task`). */
interface RowKey {
  due?: string;
  task?: string;
}

interface Moving {
  title: string;
  due: Day | null;
  /** `ticket`: the person the dialog was opened for; the change and its «تراجع» are theirs alone (SEC-7). */
  save(date: Day, ticket: ScopeTicket): Promise<boolean>;
  /** The row it was opened from, and its list item: after the save the focus goes back to the row, wherever it was
   *  drawn anew, else on to the next one. */
  row: RowKey;
  from: HTMLElement | null;
}

/** What a row can do from the report itself: done, or a new date (3.7). Without it the report is read-only. */
interface RowActions {
  online: boolean;
  /** `from` is the row, so the focus can go on to the next one once it is done. */
  done(from: HTMLElement | null): void;
  /** `from` is the row: the focus comes back to it after the new date. */
  move(from: HTMLElement | null): void;
}

const failureOf = (failure: unknown): Note => ({ message: failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE });

/** The cells of one row, a milestone's or a task's: its name (a link for a milestone), its goal, its date, and «إنجاز»
 *  and «نقل الموعد» when the report can change it. */
function Row({
  rowKey,
  title,
  href,
  goal,
  due,
  offset,
  actions,
}: {
  rowKey: { due?: string; task?: string };
  title: string;
  href?: string;
  goal: string | undefined;
  due: Day;
  offset: number;
  actions?: RowActions;
}) {
  return (
    <li class="due-row" data-due={rowKey.due} data-due-task={rowKey.task}>
      <span class="due-main">
        {href === undefined ? <bdi>{title}</bdi> : <a href={href}>{title}</a>}
        {goal !== undefined && <Badge>{goal}</Badge>}
      </span>
      <span class="due-meta">
        <span>{fmt.day(due)}</span>
        <Badge tone={offset < 0 ? 'late' : 'neutral'}>{relativeDays(offset)}</Badge>
      </span>
      {actions !== undefined && (
        <span class="due-actions">
          <Button
            disabled={!actions.online}
            aria-label={`إنجاز: ${title}`}
            onClick={(event: MouseEvent) => actions.done((event.currentTarget as HTMLElement).closest('li'))}
          >
            إنجاز
          </Button>
          <Button disabled={!actions.online} aria-haspopup="dialog" aria-label={`نقل الموعد: ${title}`}
            onClick={(event: MouseEvent) => actions.move((event.currentTarget as HTMLElement).closest('li'))}
          >
            نقل الموعد
          </Button>
        </span>
      )}
    </li>
  );
}

function MilestoneRow({ item, titles, actions }: { item: DueItem; titles: ReadonlyMap<string, string>; actions?: (m: MilestoneFull) => RowActions }) {
  const { milestone, offset } = item;
  return (
    <Row
      rowKey={{ due: milestone.page_id }}
      title={milestone.title}
      href={`/goals/${encodeURIComponent(milestone.page_id)}`}
      goal={milestone.outcome_code === null ? undefined : titles.get(milestone.outcome_code)}
      // a due row always has a date: `dueReport` leaves the undated out
      due={milestone.due_date as Day}
      offset={offset}
      actions={actions?.(milestone)}
    />
  );
}
/** The late tasks of the goals (3.7): open, not archived, tied to a goal, and due before today, the most late first.
 *  «إنجاز» and «نقل الموعد» go through the tasks' outbox like on the tasks page, and «تراجع» takes the queued change
 *  back (or sends the opposite one when it already left). */
/** The open, not archived tasks tied to a goal whose day is past, the oldest first; with `goalRefs` only those of the
 *  goals the view shows. */
export function lateTasksOf(items: readonly TaskItem[], today: Day, goalRefs: ReadonlySet<string> | undefined): TaskItem[] {
  return items
    .filter((t) => t.goal_ref !== null && (goalRefs === undefined || goalRefs.has(t.goal_ref)))
    .filter((t) => !t.done && !t.archived && t.due_day !== null && t.due_day < today)
    .sort((a, b) => (a.due_day ?? '').localeCompare(b.due_day ?? ''));
}

/** «تراجع» of a move once it was sent: the old day `back` laid over the task as it is now (a later title, note, tick
 *  or archive stays), and only while its day is still `set`, the one this page gave it; else null (it changed since).
 *  The payload is built here: `saveTask` keeps its contract of the whole state. */
export function moveBack(current: TaskItem, set: Day, back: Day | null): TaskState | null {
  if (current.due_day !== set) return null;
  return { ...stateOf(current), due_day: back };
}

/** The goal a habit serves: its big goal, else its card. */
const habitGoal = (item: HabitTodayItem): string | null => item.habit.outcome ?? item.habit.goal_ref ?? null;

/** The habits of the goals whose period is behind (3.7; the state `late`, called «قيد الاستحقاق» or «خلف الوتيرة» and
 *  never «متأخرة», W8): with `goalRefs` only those of the goals the view shows. */
export function lateHabitsOf(items: readonly HabitTodayItem[], goalRefs: ReadonlySet<string> | undefined): HabitTodayItem[] {
  return items.filter((i) => {
    const goal = habitGoal(i);
    return i.state === 'late' && goal !== null && (goalRefs === undefined || goalRefs.has(goal));
  });
}

/** The late habits of the goals: a link to each habit (it is logged there or from «اليوم»), its goal and its state. */
function LateHabits({ late, nameOf }: { late: readonly HabitTodayItem[]; nameOf(ref: string): string | undefined }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading}>
      <h3 id={heading} class="due-heading" tabIndex={-1}>{`عادات قيد الاستحقاق (${fmt.num(late.length)})`}</h3>
      <ol class="due-list">
        {late.map((item) => {
          const goal = habitGoal(item);
          const name = goal === null ? undefined : nameOf(goal);
          return (
            <li key={item.habit.code} class="due-row" data-due-habit={item.habit.code}>
              <span class="due-main">
                <a href={`/habits/${encodeURIComponent(item.habit.code)}`}>{item.habit.title_ar}</a>
                {name !== undefined && <Badge>{name}</Badge>}
              </span>
              <span class="due-meta">
                <Badge tone="late">{lateWord(item.habit.period)}</Badge>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function LateTasks({
  tasks,
  latest,
  late,
  today,
  nameOf,
  online,
  onNote,
  onMove,
  focusNext,
}: {
  tasks: UseTasks;
  /** The task as it is now (not as it was when this list was drawn): what an undo reads. */
  latest(task: TaskItem): TaskItem;
  late: readonly TaskItem[];
  today: Day;
  nameOf(ref: string): string | undefined;
  online: boolean;
  onNote(note: Note | null): void;
  onMove(moving: Moving): void;
  focusNext(from: HTMLElement | null): () => void;
}) {
  const heading = useId();
  const now = toOrdinal(today);

  // «تراجع» belongs to the person the change was made for (SEC-7): nothing of theirs is taken back or queued once
  // another person is in force here, where it would go into that person's outbox and be sent as theirs.
  const undoBy = (eventId: string, revert: () => Promise<unknown>, ticket: ScopeTicket) => async (): Promise<void> => {
    onNote(null);
    // the page belongs to a person no longer in force here (another tab changed it): it says so, as any save does
    if (!mayAct()) {
      onNote({ message: FAILED_MESSAGE });
      return;
    }
    if (!ticketHolds(ticket)) return;
    try {
      const left = await tasks.takeBack([eventId]);
      if (!ticketHolds(ticket)) return;
      if (left.length > 0) await revert();
    } catch (failure: unknown) {
      if (!ticketHolds(ticket)) return;
      onNote(failureOf(failure));
    }
  };
  const done = async (task: TaskItem, from: HTMLElement | null): Promise<void> => {
    const focus = focusNext(from);
    const ticket = scopeTicket();
    try {
      const eventId = await tasks.tick(task, true);
      if (!ticketHolds(ticket)) return;
      // the tick is cleared only while the task is still done: one opened again since is not written over
      const reopen = async (): Promise<void> => {
        const current = latest(task);
        if (!current.done) onNote({ message: CHANGED_SINCE, subject: task.title });
        else {
          if (!ticketHolds(ticket)) throw new ScopeHeldError();
          await tasks.tick(current, false);
        }
      };
      onNote({ message: 'أُنجزت المهمة:', subject: task.title, undo: () => void undoBy(eventId, reopen, ticket)() });
      focus();
    } catch (failure: unknown) {
      onNote(failureOf(failure));
    }
  };
  const move = (task: TaskItem, from: HTMLElement | null): void =>
    onMove({
      title: task.title,
      due: task.due_day,
      row: { task: task.id },
      from,
      save: async (date, ticket) => {
        const back = task.due_day;
        const revert = async (): Promise<void> => {
          const payload = moveBack(latest(task), date, back);
          if (payload === null) onNote({ message: CHANGED_SINCE, subject: task.title });
          else {
            if (!ticketHolds(ticket)) throw new ScopeHeldError();
            await tasks.save(payload);
          }
        };
        try {
          const { eventId } = await tasks.save({ ...stateOf(task), due_day: date });
          if (!ticketHolds(ticket)) return true;
          onNote({ message: `نُقل الموعد إلى ${fmt.day(date)}:`, subject: task.title, undo: () => void undoBy(eventId, revert, ticket)() });
          return true;
        } catch (failure: unknown) {
          onNote(failureOf(failure));
          return false;
        }
      },
    });

  return (
    <section aria-labelledby={heading}>
      <h3 id={heading} class="due-heading" tabIndex={-1}>{`مهام متأخرة (${fmt.num(late.length)})`}</h3>
      <ol class="due-list">
        {late.map((task) => (
          <Row
            key={task.id}
            rowKey={{ task: task.id }}
            title={task.title}
            goal={task.goal_ref === null ? undefined : nameOf(task.goal_ref)}
            due={task.due_day ?? today}
            offset={toOrdinal(task.due_day ?? today) - now}
            actions={{ online, done: (from) => void done(task, from), move: (from) => move(task, from) }}
          />
        ))}
      </ol>
    </section>
  );
}

/** «الأقرب استحقاقاً»: the late milestones first (the most late first), the late tasks of the goals, then the coming
 *  milestones by date. */
export function DueReport({
  milestones,
  today,
  titles = new Map(),
  goalRefs,
  nameOf,
  online,
  onChanged,
  onReread,
}: {
  milestones: readonly MilestoneFull[];
  today: Day;
  /** The user's own names of their big goals by code: a code alone is never shown. */
  titles?: ReadonlyMap<string, string>;
  /** The goals the view shows («الجارية» narrows them): a late task is listed only when its goal is one of them.
   *  Without it every goal counts. */
  goalRefs?: ReadonlySet<string>;
  /** The name of the goal a task is tied to (an outcome, a card or a milestone). */
  nameOf?(ref: string): string | undefined;
  /** With these the rows offer «إنجاز» and «نقل الموعد» (a change of the plan needs a connection), and the late tasks of
   *  the goals are listed. */
  online?: boolean;
  onChanged?(row: MilestoneFull): void;
  /** After a change or its undo: the plan is read again, so every number on the page says the same. */
  onReread?(): void;
}) {
  const tasks = useTasks();
  // The tasks as they are now, read when an undo runs: a «تراجع» is a closure of the render its change was made in (it
  // waits in the toast, a move's in the dialog), and the change may have been sent and read again since. Kept here,
  // where it outlives the list of late tasks (a task done leaves it, and the list may go with it).
  const taskItems = useRef(tasks.items);
  taskItems.current = tasks.items;
  const latestTask = (task: TaskItem): TaskItem => taskItems.current.find((t) => t.id === task.id) ?? task;
  const habits = useHabitsToday('all');
  const [note, setNote] = useState<Note | null>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const [date, setDate] = useState('');
  const [dateError, setDateError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refocus, setRefocus] = useState<{ row: RowKey; fallback: () => void } | null>(null);
  // the person «نقل الموعد» was opened for: the row and the date are theirs (SEC-7)
  const movingTicket = useRef<ScopeTicket | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // A change of person: the note names the previous person's row and its «تراجع» is theirs, so it goes; the dialog
  // too, unless the page is held (it keeps what was typed, and says its save failed, until it is reloaded). `held`
  // is set just after the listeners run, so it is read a microtask later.
  useEffect(
    () =>
      onPersonChange(() => {
        setNote(null);
        queueMicrotask(() => {
          if (!scopeHeld()) setMoving(null);
        });
      }),
    [],
  );

  /** Where the focus goes once row `from` is done (it leaves the list): the next row, else the one before, else the
   *  first heading of the report. Taken before the change, given after it. */
  const focusNext = (from: HTMLElement | null): (() => void) => {
    const rows = [...(box.current?.querySelectorAll<HTMLElement>('.due-row') ?? [])];
    const at = from === null ? -1 : rows.indexOf(from);
    const row = at < 0 ? undefined : (rows[at + 1] ?? rows[at - 1]);
    const target = row?.querySelector<HTMLElement>('a, button:not([disabled])') ?? null;
    // read once the change is drawn: the row taken may be gone too, and the heading with its section; the report
    // itself is the last place (it stays, with «لا شيء مستحق» when it is empty)
    return () =>
      requestAnimationFrame(() => {
        const live = target?.isConnected === true ? target : (box.current?.querySelector<HTMLElement>('.due-heading') ?? box.current);
        live?.focus();
      });
  };

  /** «تراجع» of a milestone's change: the change the edit made, undone through the log, so a newer change of the field
   *  is never overwritten (the server refuses with a 409, said as `NOT_UNDOABLE`). */
  const undoEdit = async (change: Promise<GoalChangeOut | undefined>, ticket: ScopeTicket): Promise<void> => {
    // the change is the person's it was made for: nothing is undone for anyone else (SEC-7)
    if (!ticketHolds(ticket)) return;
    const found = await change;
    if (!ticketHolds(ticket)) return;
    if (found === undefined) {
      setNote({ message: NOT_UNDOABLE });
      return;
    }
    try {
      await undoChange(found.id);
      setNote(null);
      onReread?.();
    } catch (failure: unknown) {
      setNote(failureOf(failure));
    }
  };
  /** One PATCH of the milestone; the row on screen becomes what the server answered, and the plan is read again. A
   *  value the milestone already holds is no change: nothing is sent and no «تراجع» is offered (the server would log
   *  nothing, and the undo would find an earlier edit). */
  const edit = async (
    m: MilestoneFull,
    patch: MilestonePatch,
    field: keyof MilestonePatch & keyof MilestoneFull,
    message: string,
    ticket: ScopeTicket = scopeTicket(),
  ): Promise<boolean> => {
    const value = patch[field] ?? null;
    if (JSON.stringify(value) === JSON.stringify(m[field] ?? null)) {
      setNote(null);
      return true;
    }
    let written: Awaited<ReturnType<typeof editLogged>>;
    try {
      written = await editLogged(m.page_id, patch, field, value);
    } catch (failure: unknown) {
      // a change of person meanwhile: this page is the next person's, and the failure was not theirs to read
      if (!ticketHolds(ticket)) return false;
      setNote(failureOf(failure));
      return false;
    }
    onChanged?.(written.milestone);
    onReread?.();
    const { change } = written;
    if (change === undefined) {
      // the log could not be read: the change is made, but which one to undo is not known, so none is offered
      setNote({ message, subject: m.title });
      return true;
    }
    setNote({ message, subject: m.title, undo: () => void undoEdit(change, ticket) });
    return true;
  };
  const openMove = (next: Moving): void => {
    movingTicket.current = scopeTicket();
    setMoving(next);
    setDate(next.due ?? '');
    setDateError('');
  };
  const milestoneActions =
    onChanged === undefined
      ? undefined
      : (m: MilestoneFull): RowActions => ({
          online: online ?? true,
          done: (from) => {
            const focus = focusNext(from);
            void edit(m, { done: true }, 'done', 'أُنجزت المحطة:').then((ok) => ok && focus());
          },
          move: (from) =>
            openMove({
              title: m.title,
              due: m.due_date,
              row: { due: m.page_id },
              from,
              save: (day, ticket) => edit(m, { due_date: day }, 'due_date', `نُقل الموعد إلى ${fmt.day(day)}:`, ticket),
            }),
        });
  const saveDate = async (): Promise<void> => {
    if (moving === null || busy) return;
    if (date === '' || date < FIRST_DAY || date > LAST_DAY) {
      setDateError('اختيار يوم داخل الخطة.');
      return;
    }
    const ticket = movingTicket.current;
    // a change of person since the dialog opened: its row is the previous person's, so nothing is sent. A held page
    // keeps the dialog and says the date was not saved, as any save there does; any other closes it.
    if (ticket === null || !ticketHolds(ticket)) {
      if (scopeHeld()) setNote({ message: FAILED_MESSAGE });
      else setMoving(null);
      return;
    }
    setBusy(true);
    // where the focus goes if the row leaves the report (a task moved to a coming day): taken before the change
    const fallback = focusNext(moving.from);
    const ok = await moving.save(date, ticket);
    setBusy(false);
    if (!ok) return;
    setMoving(null);
    // a task moved to today or later is no longer late: it leaves the report, so the focus goes straight on
    const leaves = moving.row.task !== undefined && date >= today;
    setRefocus({ row: leaves ? {} : moving.row, fallback });
  };
  // After a new date the row may be drawn anew in another section (the dialog's opener is then gone, and the focus
  // with it): it goes to the row's «نقل الموعد», once it is drawn (a queued task change lands a frame or two later),
  // else on to the next row.
  useEffect(() => {
    if (refocus === null) return;
    const { row, fallback } = refocus;
    setRefocus(null);
    let tries = 0;
    const find = (): HTMLElement | undefined =>
      [...(box.current?.querySelectorAll<HTMLElement>('.due-row') ?? [])]
        .find((li) => (row.due !== undefined && li.dataset.due === row.due) || (row.task !== undefined && li.dataset.dueTask === row.task))
        ?.querySelector<HTMLElement>('button[aria-haspopup="dialog"]') ?? undefined;
    if (row.due === undefined && row.task === undefined) {
      fallback();
      return;
    }
    const step = (): void => {
      const button = find();
      if (button !== undefined) button.focus();
      else if (++tries < 10) requestAnimationFrame(step);
      else fallback();
    };
    requestAnimationFrame(step);
  }, [refocus]);
  const extras = (
    <>
      <Dialog
        open={moving !== null}
        title="نقل الموعد"
        onClose={() => setMoving(null)}
        actions={
          <>
            <Button variant="primary" disabled={busy || online === false} onClick={() => void saveDate()}>
              حفظ
            </Button>
            <Button onClick={() => setMoving(null)} disabled={busy}>
              إلغاء
            </Button>
          </>
        }
      >
        {moving !== null && <p class="due-moving">{moving.title}</p>}
        <Field
          label="الموعد الجديد"
          type="date"
          value={date}
          min={FIRST_DAY}
          max={LAST_DAY}
          error={dateError || undefined}
          onInput={(next) => {
            setDateError('');
            setDate(next);
          }}
        />
        {online === false && <p class="new-goal-note">{OFFLINE_NOTE}</p>}
      </Dialog>
      <Toast
        message={note?.message ?? ''}
        subject={note?.subject}
        action={note?.undo === undefined ? undefined : { label: 'تراجع', onAction: note.undo }}
        onDismiss={note === null ? undefined : () => setNote(null)}
      />
    </>
  );
  const late = onChanged === undefined ? [] : lateTasksOf(tasks.items, today, goalRefs);
  const lateHabits = onChanged === undefined ? [] : lateHabitsOf(habits.allItems, goalRefs);
  // the late tasks and habits are part of the report only when it is editable; then a failed reading is said
  const failed = (state: string): boolean => state === 'error' || state === 'offline';
  const unread = onChanged !== undefined && (failed(tasks.state) || failed(habits.state));
  const reading = onChanged !== undefined && (tasks.state === 'loading' || habits.state === 'loading');
  const lateTasks =
    late.length === 0 ? null : (
      <LateTasks
        tasks={tasks}
        latest={latestTask}
        late={late}
        today={today}
        nameOf={nameOf ?? ((ref) => titles.get(ref))}
        online={online ?? true}
        onNote={setNote}
        onMove={openMove}
        focusNext={focusNext}
      />
    );
  const { overdue, upcoming } = dueReport(milestones, today);
  const shown = upcoming.slice(0, UPCOMING_SHOWN);
  return (
    <div class="due" ref={box} tabIndex={-1} role="group" aria-label="الأقرب استحقاقاً">
      {unread && (
        // what is late is not known, whether milestones are listed or not: said above the list, with a retry
        <div class="due-unread">
          <p>تعذّرت قراءة المهام أو العادات الآن.</p>
          <Button
            onClick={() => {
              tasks.reload();
              habits.reload();
            }}
          >
            إعادة المحاولة
          </Button>
        </div>
      )}
      {overdue.length > 0 && (
        <section aria-labelledby="due-late">
          <h3 id="due-late" class="due-heading" tabIndex={-1}>{`متأخرة (${fmt.num(overdue.length)})`}</h3>
          <ol class="due-list">
            {overdue.map((item) => (
              <MilestoneRow key={item.milestone.page_id} item={item} titles={titles} actions={milestoneActions} />
            ))}
          </ol>
        </section>
      )}
      {lateTasks}
      {lateHabits.length > 0 && <LateHabits late={lateHabits} nameOf={nameOf ?? ((ref) => titles.get(ref))} />}
      {shown.length > 0 && (
        <section aria-labelledby="due-next">
          <h3 id="due-next" class="due-heading" tabIndex={-1}>
            القادمة
          </h3>
          <ol class="due-list">
            {shown.map((item) => (
              <MilestoneRow key={item.milestone.page_id} item={item} titles={titles} actions={milestoneActions} />
            ))}
          </ol>
          {upcoming.length > shown.length && (
            <p class="due-more">{`تُعرض أقرب ${fmt.num(shown.length)} محطة من ${fmt.num(upcoming.length)}.`}</p>
          )}
        </section>
      )}
      {/* never «لا شيء مستحق» over tasks or habits that could not be read, or are still being read */}
      {overdue.length === 0 && upcoming.length === 0 && late.length === 0 && lateHabits.length === 0 && !unread && !reading && (
        <p class="due-none">{NOTHING_DUE}</p>
      )}
      {extras}
    </div>
  );
}
