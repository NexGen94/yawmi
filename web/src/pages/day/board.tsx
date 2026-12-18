// «اليوم» (V3-05, D-171 #11, plan section 3.2): the whole day on one board. `/day` is this board and never
// sends the person on to the morning form. One column holds the tasks and the habits of the day, the other
// «خط اليوم»; above them the date, the links to the morning, the evening and the log with their state, and
// «بدء تركيز». On a phone the parts come one under the other: links, now and next, tasks, habits, the line.

import { useEffect, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';

import { scopeTicket, ticketHolds } from '../../data/cache';
import type { Day } from '../../domain/types';
import { groupsCurrentFirst, currentGroup } from '../../habits/groups';
import { HabitRow } from '../../habits/HabitRow';
import { type HabitTodayItem, useHabitsToday } from '../../habits/useHabitsToday';
import { defaultPart } from '../../lib/day-part';
import { fmt } from '../../lib/format';
import { bucketTasks, doneDayOf } from '../../tasks/buckets';
import { checkText, stateOf, TaskInvalid, TASK_TITLE_MAX } from '../../tasks/save-task';
import type { TaskItem } from '../../tasks/types';
import { useTasks } from '../../tasks/useTasks';
import { SAVE_FAILED } from '../../tasks/words';
import { ScopeHeldError } from '../../sync/outbox';
import { Button } from '../../ui/Button';
import { Disclosure } from '../../ui/Disclosure';
import { Field } from '../../ui/Field';
import { Icon, type IconShape } from '../../ui/Icon';
import { check, fwd, plus, repeat, tasks as tasksIcon, wifioff } from '../../ui/icons';
import { book, info, moon, sunrise } from '../../ui/page-icons';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast } from '../../ui/Toast';
import { useLogNote } from '../home/useLogNote';
import { TaskRow } from '../tasks/TaskRow';
import { DayTimeline } from './DayTimeline';
import { FocusStart } from './FocusStart';
import { minuteOfDay, useClock } from './useClock';
import { useDayData } from './useDayData';
import '../tasks/tasks.css';
import './board.css';

/** The late tasks the card lists; «نقل إلى اليوم» moves these and no others (plan section 8). */
export const LATE_SHOWN = 5;

interface Undo {
  eventId: string;
  revert(): Promise<unknown>;
}

interface Note {
  message: string;
  subject?: string;
  action?: { label: string; onAction(): void };
}

function BoardSkeleton() {
  return (
    <div class="board-grid board-skeleton" aria-busy="true">
      <span class="visually-hidden" role="status">
        جارٍ التحميل
      </span>
      <div class="board-col">
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
          <Skeleton inlineSize="90%" />
          <Skeleton inlineSize="80%" />
          <Skeleton inlineSize="70%" />
        </div>
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="35%" />
          <Skeleton inlineSize="85%" />
          <Skeleton inlineSize="75%" />
        </div>
      </div>
      <div class="board-col">
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="30%" />
          <Skeleton blockSize="320px" inlineSize="100%" />
        </div>
      </div>
    </div>
  );
}

interface DayLinkProps {
  href: string;
  icon: IconShape;
  label: string;
  state: string;
  done: boolean;
}

function DayLink({ href, icon, label, state, done }: DayLinkProps) {
  return (
    <a class={done ? 'day-link day-link-done' : 'day-link'} href={href}>
      <Icon icon={icon} />
      <span class="day-link-t">{label}</span>
      {state !== '' && (
        <span class="day-link-state">
          {done && <Icon icon={check} size={16} />}
          {state}
        </span>
      )}
    </a>
  );
}

/** The inline add of the board: a title, Enter adds it to today. */
function AddToday({ onAdd }: { onAdd(title: string): Promise<boolean> }) {
  const [title, setTitle] = useState('');
  const [said, setSaid] = useState<string | undefined>();
  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    try {
      const text = checkText(title, null).title;
      if (await onAdd(text)) setTitle('');
    } catch (error: unknown) {
      if (!(error instanceof TaskInvalid)) throw error;
      setSaid(error.message);
    }
  };
  return (
    <form class="board-add" onSubmit={(event) => void submit(event)} noValidate>
      <Field
        label="إضافة مهمة إلى اليوم"
        placeholder="عنوان قصير"
        value={title}
        maxLength={TASK_TITLE_MAX}
        autoComplete="off"
        hint={said}
        onInput={(value) => {
          setTitle(value);
          if (said !== undefined) setSaid(undefined);
        }}
      />
      <Button type="submit" class="board-add-btn">
        <Icon icon={plus} size={16} />
        إضافة
      </Button>
    </form>
  );
}

interface BoardTasksProps {
  today: Day;
  items: readonly TaskItem[];
  onTick(task: TaskItem): void;
  onOpen(task: TaskItem): void;
  onMoveLate(late: readonly TaskItem[]): void;
  onAdd(title: string): Promise<boolean>;
}

function BoardTasks({ today, items, onTick, onOpen, onMoveLate, onAdd }: BoardTasksProps) {
  const buckets = bucketTasks(items, today);
  const late = buckets.overdue;
  const lateShown = late.slice(0, LATE_SHOWN);
  const due = buckets.today;
  const doneToday = buckets.done.filter((t) => doneDayOf(t) === today);
  const allDone = late.length === 0 && due.length === 0 && doneToday.length > 0;
  const row = (task: TaskItem) => (
    <TaskRow key={task.id} task={task} today={today} goal={null} onTick={onTick} onOpen={onOpen} onToToday={() => onMoveLate([task])} />
  );
  return (
    <>
      {late.length > 0 && (
        <div class="board-group">
          <div class="board-group-head">
            <h3 class="board-group-t">{`متأخرة (${fmt.num(late.length)})`}</h3>
            <Button
              class="board-move"
              onClick={() => onMoveLate(lateShown)}
              aria-label={`${lateShown.length === 1 ? 'نقل إلى اليوم' : 'نقل الكل إلى اليوم'}: ${fmt.count(lateShown.length, 'task')}`}
            >
              {lateShown.length === 1 ? 'نقل إلى اليوم' : 'نقل الكل إلى اليوم'}
            </Button>
          </div>
          <ul class="task-list">{lateShown.map(row)}</ul>
          {late.length > lateShown.length && (
            <a class="board-more" href="/tasks">
              {`${fmt.stat(late.length - lateShown.length, 'task')} أخرى في المهام`}
              <Icon icon={fwd} size={16} flip />
            </a>
          )}
        </div>
      )}
      <div class="board-group">
        <h3 class="board-group-t">{`مستحقة اليوم (${fmt.num(due.length)})`}</h3>
        {allDone ? (
          <p class="board-all-done">
            <Icon icon={check} size={16} />
            أُنجزت كل مهام اليوم
          </p>
        ) : due.length === 0 ? (
          <p class="board-quiet">لا مهام مستحقة اليوم.</p>
        ) : (
          <ul class="task-list">{due.map(row)}</ul>
        )}
        <AddToday onAdd={onAdd} />
      </div>
      {doneToday.length > 0 && (
        <Disclosure summary={`منجزة اليوم (${fmt.num(doneToday.length)})`} defaultOpen={allDone}>
          <ul class="task-list">{doneToday.map(row)}</ul>
        </Disclosure>
      )}
    </>
  );
}

interface BoardHabitsProps {
  items: readonly HabitTodayItem[];
  now: Date;
  morningSaved: boolean;
  onTick(code: string): void;
  onAdd(code: string, step: number): void;
  onUntick(code: string): void;
  onSkip(code: string): void;
}

function BoardHabits({ items, now, morningSaved, onTick, onAdd, onUntick, onSkip }: BoardHabitsProps) {
  const groups = groupsCurrentFirst(currentGroup(now, morningSaved));
  if (items.length === 0) return <p class="board-quiet">لا عادات مجدولة اليوم.</p>;
  return (
    <>
      {groups.map((group, i) => {
        const rows = items.filter((item) => item.group === group.key);
        if (rows.length === 0) return null;
        return (
          <div class="board-group" key={group.key}>
            <h3 class="board-group-t">
              {group.title}
              {i === 0 && <span class="board-now-tag">الآن</span>}
            </h3>
            <ul class="habit-list">
              {rows.map((item) => (
                <HabitRow
                  key={item.habit.code}
                  item={item}
                  celebrate
                  onTick={() => onTick(item.habit.code)}
                  onAdd={(step) => onAdd(item.habit.code, step)}
                  onUntick={() => onUntick(item.habit.code)}
                  onSkip={() => onSkip(item.habit.code)}
                />
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}

export default function DayBoard() {
  const { route } = useLocation();
  const data = useDayData();
  const tasks = useTasks();
  const habits = useHabitsToday('due');
  const habitNote = useLogNote(habits);
  const now = useClock();
  const today = data.day;
  const [note, setNote] = useState<Note | null>(null);

  // a newer habit note takes the toast over
  useEffect(() => {
    if (habitNote.message) setNote(null);
  }, [habitNote.message]);

  const morningSaved = data.entries.some((e) => e.day === today && e.part === 'morning');
  const eveningClosed = data.entries.some((e) => e.day === today && e.part === 'evening');

  const say = (message: string, undo?: Undo[], subject?: string): void => {
    habitNote.dismiss();
    setNote({
      message,
      subject,
      action:
        undo === undefined || undo.length === 0
          ? undefined
          : {
              label: 'تراجع',
              onAction: () => {
                setNote(null);
                void undoAll(undo);
              },
            },
    });
  };
  /** Takes each change back: out of the outbox while it is there, else by the opposite change. */
  const undoAll = async (undo: Undo[]): Promise<void> => {
    try {
      const ticket = scopeTicket();
      const left = await tasks.takeBack(undo.map((u) => u.eventId));
      for (const u of undo) {
        if (!left.includes(u.eventId)) continue;
        // A change of person in this tab partway: A's reverts must not be queued for B (SEC-7).
        if (!ticketHolds(ticket)) throw new ScopeHeldError();
        await u.revert();
      }
    } catch {
      setNote({ message: SAVE_FAILED });
    }
  };
  const latest = (id: string): TaskItem | undefined => tasks.items.find((t) => t.id === id);
  const guard = async (work: () => Promise<void>): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch {
      setNote({ message: SAVE_FAILED });
      return false;
    }
  };

  const tick = (task: TaskItem): void => {
    void guard(async () => {
      const done = !task.done;
      const eventId = await tasks.tick(task, done);
      say(done ? 'أُنجزت' : 'أُعيدت إلى المفتوحة', [{ eventId, revert: () => tasks.tick(latest(task.id) ?? task, !done) }], task.title);
    });
  };

  const moveLate = (late: readonly TaskItem[]): void => {
    void guard(async () => {
      const ticket = scopeTicket();
      const undo: Undo[] = [];
      for (const task of late) {
        if (!ticketHolds(ticket)) throw new ScopeHeldError();
        const { eventId } = await tasks.save({ ...stateOf(task), due_day: today });
        undo.push({ eventId, revert: () => tasks.save({ ...stateOf(latest(task.id) ?? task), due_day: task.due_day }) });
      }
      if (!ticketHolds(ticket)) throw new ScopeHeldError();
      say(undo.length === 1 ? 'نُقلت إلى اليوم' : `نُقلت إلى اليوم: ${fmt.count(undo.length, 'task')}`, undo, undo.length === 1 ? late[0]?.title : undefined);
    });
  };

  const add = (title: string): Promise<boolean> =>
    guard(async () => {
      const made = { title, due_day: today, goal_ref: null, note: null };
      const { id, eventId } = await tasks.add(made);
      say('أُضيفت مهمة إلى اليوم', [{ eventId, revert: () => tasks.save({ id, ...made, done: false, archived: true }) }], title);
    });

  const buckets = bucketTasks(tasks.items, today);
  const tasksToday = buckets.overdue.length + buckets.today.length + buckets.done.filter((t) => doneDayOf(t) === today).length;
  const loading = tasks.state === 'loading' && habits.state === 'loading' && tasks.items.length === 0 && habits.items.length === 0;
  // Empty only on two answers of the server: a refused or lost read is its card's error or offline state.
  const known = tasks.state === 'ready' && habits.state === 'ready' && habits.loaded;
  const empty = known && tasksToday === 0 && habits.items.length === 0;
  const firstRun = empty && tasks.items.length === 0 && habits.allItems.length === 0;
  const minute = minuteOfDay(now);

  // «الخطوة التالية»: the morning until it is saved, the evening from 15:00 until the day is closed, else a focus
  const part = defaultPart(now);
  const next =
    part === 'morning' && !morningSaved
      ? { href: '/day/morning', icon: sunrise, label: 'حفظ الصباح' }
      : part === 'evening' && !eveningClosed
        ? { href: '/day/evening', icon: moon, label: 'إغلاق اليوم' }
        : null;
  // after a saved morning, its planned minutes (GPT review r1 #4)
  const planned = data.entries.find((e) => e.day === today && e.part === 'morning')?.answers.planned_minutes;

  const header = (
    <div class="board-head">
      <div class="board-title">
        <p class="board-date">{fmt.day(today)}</p>
        <h1 tabIndex={-1}>اليوم</h1>
      </div>
      {next === null ? (
        <FocusStart class="btn btn-primary board-next" planned={typeof planned === 'number' ? planned : null} />
      ) : (
        <a class="btn btn-primary board-next" href={next.href}>
          <Icon icon={next.icon} size={16} />
          {next.label}
        </a>
      )}
    </div>
  );

  const links = (
    <nav class="day-links" aria-label="يوميات اليوم">
      <DayLink href="/day/morning" icon={sunrise} label="يومية الصباح" state={morningSaved ? 'محفوظة' : 'لم تُحفظ'} done={morningSaved} />
      <DayLink href="/day/evening" icon={moon} label="يومية المساء" state={eveningClosed ? 'مغلقة' : 'مفتوحة'} done={eveningClosed} />
      <DayLink href="/day/log" icon={book} label="الحماس والامتنان" state="" done={false} />
    </nav>
  );

  const offline = data.offline || tasks.state === 'offline' || habits.state === 'offline';

  // The shell keeps a refused save of the day off `/day*` (the forms say it, with the reason and a retry); the
  // board is on `/day` too, so it names the side to open.
  const refusedParts = new Set(
    data.quarantine.flatMap((e) => {
      if (e.type === 'journal_saved') {
        const part = (e.payload as { part?: unknown }).part;
        return part === 'morning' || part === 'evening' ? [part] : [];
      }
      return e.type === 'mood_logged' || e.type === 'day_closed' ? ['evening' as const] : [];
    }),
  );

  const tasksCard = (
    <section class="card board-card" aria-labelledby="board-tasks-t">
      <div class="board-card-head">
        <h2 id="board-tasks-t" class="card-title">
          مهام اليوم
        </h2>
        <a class="board-more" href="/tasks">
          كل المهام
          <Icon icon={fwd} size={16} flip />
        </a>
      </div>
      <StateFrame state={tasks.state} stale={tasks.stale} cachedAt={tasks.cachedAt} emptyText="" onRetry={tasks.reload}>
        <BoardTasks today={today} items={tasks.items} onTick={tick} onOpen={(task) => route(`/tasks?task=${encodeURIComponent(task.id)}`)} onMoveLate={moveLate} onAdd={add} />
      </StateFrame>
      {/* Offline with no saved list the frame shows its note only; the add stays, since the board says changes
          are kept on the device and sent later (GPT review r1 #2) */}
      {tasks.state === 'offline' && !tasks.stale && <AddToday onAdd={add} />}
    </section>
  );

  const habitsCard = (
    <section class="card board-card" aria-labelledby="board-habits-t">
      <div class="board-card-head">
        <h2 id="board-habits-t" class="card-title">
          عادات اليوم
          {habits.due > 0 && <span class="board-count">{`${fmt.num(habits.done)} من ${fmt.num(habits.due)}`}</span>}
        </h2>
        <a class="board-more" href="/habits">
          كل العادات
          <Icon icon={fwd} size={16} flip />
        </a>
      </div>
      <StateFrame state={habits.state} stale={habits.stale} emptyText="" onRetry={habits.reload}>
        <BoardHabits
          items={habits.items}
          now={now}
          morningSaved={morningSaved}
          onTick={(code) => void habits.tick(code)}
          onAdd={(code, step) => void habits.add(code, step)}
          onUntick={habitNote.untick}
          onSkip={(code) => void habits.skip(code)}
        />
      </StateFrame>
    </section>
  );

  const emptyCard = (
    <section class="card board-card board-empty" aria-labelledby="board-empty-t">
      <h2 id="board-empty-t" class="visually-hidden">
        مهام اليوم وعاداته
      </h2>
      <div class="state-message state-empty">
        <span class="state-icon" aria-hidden="true">
          <Icon icon={firstRun ? repeat : tasksIcon} size={24} />
        </span>
        <p class="state-title">{firstRun ? 'أول يوم هنا' : 'يوم هادئ بلا مهام ولا عادات مجدولة'}</p>
        <p class="state-text">
          {firstRun ? 'مهمة لليوم أو عادة للمتابعة تكفي للبدء، ثم يظهر اليوم كله هنا.' : 'مهمة أو عادة تملأ اليوم، أو يبقى هادئاً كما هو.'}
        </p>
        <div class="state-action board-empty-actions">
          <a class="btn btn-primary" href="/tasks?new=1&due=today">
            مهمة جديدة
          </a>
          <a class="btn btn-quiet" href="/habits/new">
            عادة جديدة
          </a>
        </div>
      </div>
    </section>
  );

  return (
    <div class="board">
      {header}
      {links}
      {offline && (
        <p class="board-offline" role="status">
          <Icon icon={wifioff} size={16} />
          بلا اتصال. ما يُسجَّل هنا يُحفظ على هذا الجهاز ويُرسل حين يعود الاتصال.
        </p>
      )}
      {[...refusedParts].map((part) => (
        <p key={part} class="board-refused" role="alert">
          <Icon icon={info} size={16} />
          {`لم يقبل الخادم حفظ ${part === 'morning' ? 'يومية الصباح' : 'يومية المساء'}. السبب وإعادة المحاولة في صفحتها.`}
          <a class="board-more" href={`/day/${part}`}>
            {`فتح ${part === 'morning' ? 'يومية الصباح' : 'يومية المساء'}`}
          </a>
        </p>
      ))}
      {loading ? (
        <BoardSkeleton />
      ) : (
        // The parts in reading order, which is the phone's drawn order: «الآن والتالي», the tasks and habits, the
        // hours. On a wide screen the grid puts the first and the last in the side column (GPT review r1 #4).
        <div class="board-grid">
          <DayTimeline day={today} minute={minute} between={<div class="board-col board-main">{empty ? emptyCard : [tasksCard, habitsCard]}</div>} />
        </div>
      )}
      <Toast
        message={note?.message ?? habitNote.message}
        subject={note?.subject}
        action={note ? note.action : habitNote.action}
        onDismiss={note ? () => setNote(null) : habitNote.message ? habitNote.dismiss : undefined}
      />
    </div>
  );
}
