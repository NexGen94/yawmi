import { useLocation } from 'preact-iso';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { scopeTicket, ticketHolds } from '../../data/cache';
import { useSyncFavorites } from '../../data/favorites-sync';
import type { Day } from '../../domain/types';
import { useGoals, useToday } from '../../goals/data';
import { useOnline } from '../../lib/use-online';
import { fmt } from '../../lib/format';
import { escapeOnNotice } from '../../lib/notice-key';
import { useCalendar } from '../../settings/calendar';
import { ScopeHeldError } from '../../sync/outbox';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Icon } from '../../ui/Icon';
import { inbox } from '../../ui/icons';
import { Segmented } from '../../ui/Segmented';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast } from '../../ui/Toast';
import { bucketTasks } from '../../tasks/buckets';
import { DEFAULT_CHIP, dueChips } from '../../tasks/chips';
import { goalChoices, goalTitle } from '../../tasks/goals';
import { stateOf } from '../../tasks/save-task';
import { parseScope } from '../../tasks/scope';
import { goalSections, sectionCount, sectionsOf } from '../../tasks/sections';
import type { Scope, TaskItem } from '../../tasks/types';
import { useTasks } from '../../tasks/useTasks';
import {
  EMPTY_TEXT,
  EMPTY_TITLE,
  lateCount,
  lateWord,
  OFFLINE_NOTE,
  openWord,
  REFRESH_FAILED,
  SAVE_FAILED,
  SCOPES,
  scopeEmpty,
  WRITES_NOTE,
} from '../../tasks/words';
import { type Handoff, neighbourOf, partOf, settle, todayHeading } from './handoff';
import { QuickAdd } from './QuickAdd';
import { TaskForm, type TaskFormValues } from './TaskForm';
import { TaskRow } from './TaskRow';
import { goalFacet, summarise, TasksAside } from './TasksAside';
import './tasks.css';

interface Note {
  message: string;
  /** What a person called the thing the message is about (a task's title): drawn after the message, isolated. */
  subject?: string;
  action?: { label: string; onAction(): void };
}

/** One change to take back: the event to remove from the outbox while it is still there, and what undoes
 *  it once the outbox has sent it. */
interface Undo {
  eventId: string;
  revert(): Promise<unknown>;
}

function ListSkeleton() {
  return (
    <div class="tasks-layout">
      <div class="tasks-skeleton">
        <Skeleton blockSize="var(--hit)" inlineSize="min(100%, 320px)" />
        <Skeleton blockSize="calc(var(--hit) * 2)" />
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="30%" />
          <Skeleton blockSize="var(--hit)" />
          <Skeleton blockSize="var(--hit)" />
          <Skeleton blockSize="var(--hit)" />
        </div>
      </div>
      {/* the two side cards, «ملخص» and «الأهداف» */}
      <div class="tasks-aside" aria-hidden="true">
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
          <Skeleton blockSize="calc(var(--hit) * 2)" />
        </div>
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
          <Skeleton blockSize="var(--hit)" />
          <Skeleton blockSize="var(--hit)" />
        </div>
      </div>
    </div>
  );
}

const SCOPE_WORD = (due: Day | null, today: Day): string => (due === null ? 'بلا موعد' : due <= today ? 'اليوم' : 'القادمة');

export default function TasksPage() {
  const location = useLocation();
  const today = useToday();
  const online = useOnline();
  const tasks = useTasks();
  const goalsRead = useGoals();
  const goals = goalsRead.data;
  const choices = useMemo(() => goalChoices(goals), [goals]);
  const { weekStart } = useCalendar();

  const query = location.query;
  const scope = parseScope(query.scope);
  const byGoal = query.group === 'goal';
  const wanted = query.goal;
  const goalFilter =
    wanted !== undefined && wanted !== '' && (wanted === 'free' || goalTitle(goals, wanted) !== null || tasks.items.some((t) => t.goal_ref === wanted))
      ? wanted
      : undefined;
  const goalName = (ref: string | null): string | null => (ref === null ? null : (goalTitle(goals, ref) ?? null));

  // The stars of the side panel follow the tasks this page holds: a task that is gone or done leaves them,
  // a renamed one is renamed there. Only on a fresh, whole reading (not a saved copy, not a failed one).
  const liveTasks = useMemo(() => {
    if (tasks.state !== 'ready' || !tasks.fresh || tasks.stale || tasks.failed) return null;
    const titles = new Map(tasks.items.filter((t) => !t.done).map((t) => [t.id, t.title]));
    return (ref: string): string | undefined => titles.get(ref);
  }, [tasks.state, tasks.fresh, tasks.stale, tasks.failed, tasks.items]);
  useSyncFavorites('task', liveTasks);

  const itemsRef = useRef(tasks.items);
  itemsRef.current = tasks.items;
  const latest = (id: string): TaskItem | undefined => itemsRef.current.find((t) => t.id === id);

  /* ---------- the note at the bottom (a calm line, «تراجع» when the change can be taken back) ---------- */
  const [note, setNote] = useState<Note | null>(null);
  const say = (message: string, undo?: Undo[], subject?: string): void =>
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
  useEffect(() => {
    if (note === null) return;
    const onKey = (event: KeyboardEvent): void => {
      if (!escapeOnNotice(event) || document.querySelector('.layer') !== null) return;
      setNote(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [note]);

  /* ---------- the form lives in the address, and opening it pushes a history step ---------- */
  const pushed = useRef(false);
  const href = (q: Record<string, string | undefined>): string => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params.set(k, v);
    const text = params.toString();
    return text === '' ? '/tasks' : `/tasks?${text}`;
  };
  const openForm = (key: 'new' | 'task', value: string): void => {
    pushed.current = true;
    location.route(href({ ...query, new: undefined, task: undefined, due: undefined, [key]: value }));
  };
  const closeForm = (): void => {
    if (pushed.current) {
      pushed.current = false;
      history.back();
    } else {
      location.route(href({ ...query, new: undefined, task: undefined, due: undefined }), true);
    }
  };
  const editing = query.task === undefined ? undefined : tasks.items.find((t) => t.id === query.task);
  // a new task can be written in any state (it goes to the outbox); an edit needs the task to be known
  const formOpen = query.new === '1' || editing !== undefined;

  /* ---------- the keyboard follows a control that leaves ---------- */
  // Named before a change and spent after it is drawn, when the focus is lost (see handoff.ts). While the
  // form is open it waits: a dialog pulls the focus back into itself.
  const handoff = useRef<Handoff | null>(null);
  useEffect(() => {
    const waiting = handoff.current;
    if (waiting === null || formOpen) return;
    if (settle(waiting)) handoff.current = null;
  });

  /* ---------- rows ---------- */
  const filtered = useMemo(
    () => tasks.items.filter((t) => goalFilter === undefined || (goalFilter === 'free' ? t.goal_ref === null : t.goal_ref === goalFilter)),
    [tasks.items, goalFilter],
  );
  const all = useMemo(() => bucketTasks(tasks.items, today), [tasks.items, today]);
  const buckets = useMemo(() => bucketTasks(filtered, today), [filtered, today]);
  const counts: Record<Scope, number> = {
    today: buckets.overdue.length + buckets.today.length,
    upcoming: buckets.upcoming.length,
    nodate: buckets.nodate.length,
    done: buckets.done.length,
  };

  // A row ticked here stays where it is until the scope, the grouping or the filter changes.
  const key = `${scope}|${byGoal}|${goalFilter ?? ''}`;
  const [kept, setKept] = useState<{ key: string; snap: Map<string, TaskItem> }>({ key, snap: new Map() });
  const snap = kept.key === key ? kept.snap : new Map<string, TaskItem>();
  const keep = (task: TaskItem): void =>
    setKept((k) => {
      const map = new Map(k.key === key ? k.snap : []);
      if (!map.has(task.id)) map.set(task.id, task);
      return { key, snap: map };
    });
  const rows = useMemo(() => {
    const base = scope === 'today' ? [...buckets.overdue, ...buckets.today] : buckets[scope];
    const ids = new Set(base.map((t) => t.id));
    const list = [...base];
    for (const id of snap.keys()) {
      const live = filtered.find((t) => t.id === id);
      if (live !== undefined && !ids.has(id)) {
        list.push(live);
        ids.add(id);
      }
    }
    return list;
  }, [scope, buckets, filtered, snap]);
  const sections = byGoal ? goalSections(scope, rows, snap, choices) : sectionsOf(scope, rows, snap, today);
  const late = filtered.filter((t) => !t.done && t.due_day !== null && t.due_day < today);

  const choose = (next: { scope?: Scope; group?: boolean; goal?: string | null }): void => {
    setKept({ key: '', snap: new Map() });
    const nextScope = next.scope ?? scope;
    location.route(
      href({
        scope: nextScope === 'today' ? undefined : nextScope,
        group: (next.group ?? byGoal) ? 'goal' : undefined,
        goal: next.goal === null ? undefined : (next.goal ?? goalFilter),
      }),
      true,
    );
  };

  /* ---------- what a person can do ---------- */
  /** Runs a change; a write that fails says so in the note and drops the hand-off. true: it was queued. */
  const guard = async (work: () => Promise<void>): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch {
      handoff.current = null;
      setNote({ message: SAVE_FAILED });
      return false;
    }
  };

  const tick = (task: TaskItem): Promise<boolean> =>
    guard(async () => {
      keep(task);
      const done = !task.done;
      const eventId = await tasks.tick(task, done);
      say(done ? 'أُنجزت' : 'أُعيدت إلى المفتوحة', [{ eventId, revert: () => tasks.tick(latest(task.id) ?? task, !done) }], task.title);
    });

  const moveTo = (task: TaskItem, due: Day | null): Promise<{ eventId: string }> =>
    tasks.save({ ...stateOf(task), due_day: due }).then(({ eventId }) => ({ eventId }));

  const toToday = (task: TaskItem): Promise<boolean> => {
    // the row is built again in the today section: on to the next overdue «لليوم», else the moved row
    const next = neighbourOf(task.id, '.task-act');
    handoff.current = { pick: () => partOf(next, '.task-act') ?? partOf(task.id, '.task-title'), afterForm: false };
    return guard(async () => {
      const { eventId } = await moveTo(task, today);
      say('نُقلت إلى اليوم', [{ eventId, revert: () => tasks.save({ ...stateOf(latest(task.id) ?? task), due_day: task.due_day }) }], task.title);
    });
  };

  const allToToday = (): Promise<boolean> => {
    // the button is not drawn once nothing is late: the heading of the today section takes the focus
    handoff.current = { pick: todayHeading, afterForm: false };
    return guard(async () => {
      const ticket = scopeTicket();
      const undo: Undo[] = [];
      for (const task of late) {
        // The throw reaches `guard`, which shows the existing failure note and drops the hand-off.
        if (!ticketHolds(ticket)) throw new ScopeHeldError();
        const { eventId } = await moveTo(task, today);
        undo.push({ eventId, revert: () => tasks.save({ ...stateOf(latest(task.id) ?? task), due_day: task.due_day }) });
      }
      if (!ticketHolds(ticket)) throw new ScopeHeldError();
      say(`نُقلت إلى اليوم: ${fmt.count(undo.length, 'task')}`, undo);
    });
  };

  const add = (task: { title: string; due_day: Day | null }): Promise<boolean> =>
    guard(async () => {
      const goal_ref = goalFilter !== undefined && goalFilter !== 'free' ? goalFilter : null;
      const made = { title: task.title, due_day: task.due_day, goal_ref, note: null };
      const { id, eventId } = await tasks.add(made);
      say(`أُضيفت مهمة إلى «${SCOPE_WORD(task.due_day, today)}»`, [{ eventId, revert: () => tasks.save({ id, ...made, done: false, archived: true }) }], task.title);
    });

  const saveForm = async (values: TaskFormValues): Promise<void> => {
    if (editing === undefined) {
      const { id, eventId } = await tasks.add(values);
      say(`أُضيفت مهمة إلى «${SCOPE_WORD(values.due_day, today)}»`, [{ eventId, revert: () => tasks.save({ id, ...values, done: false, archived: true }) }], values.title);
    } else {
      const before = stateOf(editing);
      // the row may leave this scope with its new day: on to the next row, read before the change
      const next = neighbourOf(before.id, '.task-title');
      const { eventId } = await tasks.save({ ...before, ...values });
      say('حُفظت المهمة', [{ eventId, revert: () => tasks.save(before) }], values.title);
      handoff.current = { pick: () => partOf(before.id, '.task-title') ?? partOf(next, '.task-title'), afterForm: true };
    }
    closeForm();
  };

  const archiveForm = async (): Promise<void> => {
    if (editing === undefined) return;
    const before = stateOf(editing);
    // the row the focus came from is gone: the next row's title, else the page heading, once the dialog has closed
    const next = neighbourOf(before.id, '.task-title');
    const { eventId } = await tasks.save({ ...before, archived: true });
    say('أُرشفت المهمة', [{ eventId, revert: () => tasks.save({ ...before, archived: false }) }], before.title);
    handoff.current = { pick: () => partOf(next, '.task-title'), afterForm: true };
    closeForm();
  };

  /* ---------- the page ---------- */
  const open = all.overdue.length + all.today.length + all.upcoming.length + all.nodate.length;
  const meta = all.overdue.length > 0 ? `${openWord(open)} · ${lateWord(all.overdue.length)}` : openWord(open);
  const none = tasks.items.length === 0;
  const chipsNow = dueChips(today, weekStart);
  // «في التقويم» of the quick rail (`?new=1&due=today`) opens the form on today, whatever scope is open
  const defaultDue = query.due === 'today' ? today : (chipsNow.find((c) => c.id === DEFAULT_CHIP[scope])?.due ?? null);

  const bulk = (
    <Button class="task-bulk-btn" onClick={() => void allToToday()} aria-label={`نقل الكل إلى اليوم: ${fmt.count(late.length, 'task')}`}>
      نقل الكل إلى اليوم
    </Button>
  );

  // V3-13 (D-159): with no task at all the page keeps its whole frame, as V3-00 (`?screen=tasks&state=empty`) does; the
  // empty words are a card in the list's own column, beside the summary, under the scopes and the quick add.
  const nothing = (
    <Card class="task-empty">
      <span class="state-icon" aria-hidden="true">
        <Icon icon={inbox} size={24} />
      </span>
      <p class="state-title">{EMPTY_TITLE}</p>
      <p class="state-text">{EMPTY_TEXT}</p>
    </Card>
  );
  const filled =
    rows.length === 0 ? (
      <div class="task-nothing">
        <p>
          {goalFilter !== undefined
            ? `لا مهام ${goalFilter === 'free' ? 'بلا هدف' : 'لهذا الهدف'} في «${SCOPES.find((s) => s.value === scope)?.label ?? ''}».`
            : scopeEmpty(scope)}
        </p>
        {goalFilter !== undefined && <Button onClick={() => choose({ goal: null })}>عرض كل المهام</Button>}
        {goalFilter === undefined && scope === 'today' && counts.upcoming > 0 && (
          <Button onClick={() => choose({ scope: 'upcoming' })}>{`القادمة (${fmt.num(counts.upcoming)})`}</Button>
        )}
      </div>
    ) : (
      <div class="task-sections">
        {byGoal && scope === 'today' && late.length > 0 && (
          <div class="task-bulk">
            <span class="task-bulk-text">
              <span class="task-dot" aria-hidden="true" />
              {lateCount(late.length)}
            </span>
            {bulk}
          </div>
        )}
        {sections.map((s) => (
          <section key={s.key} class={s.late ? 'task-section task-section-late' : 'task-section'} aria-labelledby={`tasks-${s.key}`}>
            <div class="task-section-head">
              <h2 id={`tasks-${s.key}`} tabIndex={-1}>
                {s.title}
              </h2>
              {s.late && <Badge>{fmt.num(s.tasks.length)}</Badge>}
              {!s.late && <span class="task-count">{sectionCount(s.tasks.length)}</span>}
              {s.late && scope === 'today' && !byGoal && late.length > 0 && bulk}
            </div>
            <ul class="task-list">
              {s.tasks.map((t) => (
                <TaskRow
                  key={t.id}
                  task={t}
                  today={today}
                  goal={goalName(t.goal_ref)}
                  hideGoal={s.goal !== undefined}
                  showToToday={scope === 'today'}
                  onTick={(task) => void tick(task)}
                  onOpen={(task) => openForm('task', task.id)}
                  onToToday={(task) => void toToday(task)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  const list = none ? nothing : filled;

  const filterName = goalFilter === undefined ? null : goalFilter === 'free' ? 'بلا هدف فقط' : (goalName(goalFilter) ?? 'الهدف');

  const quick = <QuickAdd key={`${scope}|${goalFilter ?? ''}`} scope={scope} today={today} weekStart={weekStart} onAdd={add} />;

  return (
    <>
      <div class="tasks-head">
        <h1 tabIndex={-1}>المهام</h1>
        <Button variant="primary" aria-haspopup="dialog" onClick={() => openForm('new', '1')}>
          مهمة جديدة
        </Button>
      </div>
      <p class="tasks-meta">{(tasks.state === 'ready' || tasks.state === 'offline' || tasks.failed) && !none ? meta : ''}</p>
      <StateFrame
        state={tasks.state}
        stale={tasks.stale}
        cachedAt={tasks.cachedAt}
        failedText={REFRESH_FAILED}
        emptyText={EMPTY_TITLE}
        onRetry={tasks.reload}
        skeleton={<ListSkeleton />}
      >
        {tasks.failed && <p class="tasks-note">{WRITES_NOTE}</p>}
        {(tasks.state === 'offline' || !online) && <p class="tasks-note">{OFFLINE_NOTE}</p>}
        <div class="tasks-filters" role="group" aria-label="ترشيح المهام">
          <Segmented
            label="القسم"
            options={SCOPES.map((s) => ({ value: s.value, label: `${s.label} ${fmt.num(counts[s.value])}` }))}
            value={scope}
            onChange={(value) => choose({ scope: value })}
          />
          <div class="tasks-tools">
            <button type="button" class="chip" aria-pressed={byGoal ? 'true' : 'false'} onClick={() => choose({ group: !byGoal })}>
              {byGoal && (
                <svg class="chip-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" />
                </svg>
              )}
              تجميع بالهدف
            </button>
            {filterName !== null && (
              <button type="button" class="chip" aria-pressed="true" onClick={() => choose({ goal: null })}>
                <svg class="chip-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" />
                </svg>
                {`${filterName}، إزالة الترشيح`}
              </button>
            )}
          </div>
        </div>
        {/* the quick add spans both columns (the model): it stands above the list and the side column */}
        {quick}
        <div class="tasks-layout">
          <div class="tasks-main">{list}</div>
          <TasksAside
            summary={summarise(tasks.items, today)}
            facet={goalFacet(
              tasks.items,
              choices.map((c) => c.ref),
              (ref) => goalName(ref),
              goalFilter,
            )}
            chosen={goalFilter}
            onChoose={(goal) => choose({ goal })}
          />
        </div>
      </StateFrame>
      {formOpen && (
        <TaskForm
          key={editing?.id ?? 'new'}
          task={editing}
          today={today}
          weekStart={weekStart}
          defaults={{ due_day: defaultDue, goal_ref: goalFilter !== undefined && goalFilter !== 'free' ? goalFilter : null }}
          goals={choices}
          goalTitleOf={(ref) => goalTitle(goals, ref)}
          onSave={saveForm}
          onArchive={archiveForm}
          onClose={closeForm}
        />
      )}
      <Toast message={note?.message ?? ''} subject={note?.subject} action={note?.action} onDismiss={note === null ? undefined : () => setNote(null)} />
    </>
  );
}
