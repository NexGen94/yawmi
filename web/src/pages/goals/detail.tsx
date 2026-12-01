import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';

import { PaceLine, paceNum, shownEnd } from '../../charts/PaceLine';
import { Code } from '../../goals/Code';
import { useOnline, useToday } from '../../goals/data';
import { cancelEdit, editCard, editMilestone, editOutcome, redoEdit, undoChange, useGoalChanges, useGoalEdits } from '../../goals/edits';
import { useEditableGoals } from '../../goals/editable';
import { DASH, pctOrDash } from '../../goals/format';
import { Iso } from '../../goals/Iso';
import { usePace } from '../../goals/pace';
import { useGoalTasks } from '../../goals/tasks';
import { habitHref, milestonesOf, resolveGoal, titleOf, titlesOf, type GoalTarget } from '../../goals/target';
import type { CardEdit, CardFull, GoalChangeOut, GoalEditOut, GoalsSource, MilestoneFull, OutcomePatch, PaceOut } from '../../goals/types';
import { FIRST_DAY, LAST_DAY } from '../../goals/span';
import { type HabitTodayItem, useHabitsToday } from '../../habits/useHabitsToday';
import { IndicatorPanel } from '../../indicators/IndicatorPanel';
import { useIndicators } from '../../indicators/data';
import { fmt } from '../../lib/format';
import { byCodeUnit } from '../../lib/sort';
import { goalIndicatorView } from '../../progress/indicator';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast } from '../../ui/Toast';
import { useLogNote } from '../home/useLogNote';
import { EditField } from './EditField';
import { ChangeLog, EditLog } from './EditLog';
import { type LinkedHabit, LinkedHabits } from './LinkedHabits';
import { MilestoneList, type MilestoneEditInput } from './MilestoneList';
import { type NewGoalKind, NewGoalDialog } from './NewGoalDialog';
import { TaskList } from './TaskList';
import './detail.css';

function DetailSkeleton() {
  return (
    <div class="gd-skeleton">
      <Skeleton blockSize="120px" />
      <Skeleton blockSize="200px" />
      <Skeleton blockSize="160px" />
    </div>
  );
}

const Facts = ({ children }: { children: ComponentChildren }) => <dl class="gd-facts">{children}</dl>;
const Fact = ({ name, children }: { name: string; children: ComponentChildren }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

/** What the pace says in words: the numbers beside the chart, and whether the pace is met only when
 *  the server says so (nothing is said for a goal with nothing to measure). */
function PaceCard({ pace }: { pace: PaceOut }) {
  const num = paceNum;
  const unit = pace.unit ? ` ${pace.unit}` : '';
  return (
    <Card title="الوتيرة">
      <PaceLine pace={pace} label="وتيرة الهدف" />
      <Facts>
        <Fact name="القيمة">{pace.current_value === null ? 'لا قراءة بعد' : `${num(pace.current_value)}${unit}`}</Fact>
        <Fact name="المتوقع اليوم">{`${num(pace.expected_today)}${unit}`}</Fact>
        {pace.projected_end !== null && <Fact name="المتوقع عند الموعد">{`${num(shownEnd(pace.projected_end, pace.target_value))} من ${num(pace.target_value)}${unit}`}</Fact>}
        <Fact name="الموعد">
          <bdi>{fmt.day(pace.due_day)}</bdi>
        </Fact>
      </Facts>
      {pace.on_pace === true && <Badge>على الوتيرة</Badge>}
      {pace.on_pace === false && <Badge tone="signal">دون الوتيرة المتوقعة</Badge>}
    </Card>
  );
}

function Summary({
  target,
  online,
  source,
  statuses,
  onStatus,
  onCard,
  onOutcome,
}: {
  target: GoalTarget;
  online: boolean;
  source: GoalsSource;
  statuses: string[];
  onStatus(card: CardFull, status: string): Promise<void>;
  /** A field of a card on the local plan (written at once). */
  onCard(card: CardFull, patch: CardEdit): Promise<void>;
  /** A field of an outcome on the local plan. */
  onOutcome(code: string, patch: OutcomePatch): Promise<void>;
}) {
  const local = source === 'local';
  if (target.kind === 'outcome') {
    const o = target.outcome;
    return (
      <Card title="الهدف">
        {local ? (
          <div class="gd-fields">
            <EditField kind="text" label="العنوان" value={o.title} maxLength={200} pending={false} source={source} disabled={!online} onSave={(title) => onOutcome(o.code, { title })} />
            <EditField kind="text" label="معيار القبول" value={o.acceptance} maxLength={2000} pending={false} source={source} disabled={!online} quietOffline onSave={(acceptance) => onOutcome(o.code, { acceptance })} />
            <EditField kind="text" label="المسار" value={o.track} maxLength={200} pending={false} source={source} disabled={!online} quietOffline onSave={(track) => onOutcome(o.code, { track })} />
            <EditField kind="text" label="الحالة" value={o.status} maxLength={100} pending={false} source={source} disabled={!online} quietOffline onSave={(status) => onOutcome(o.code, { status })} />
            <EditField
              kind="date"
              label="الموعد"
              value={o.target_date}
              min={FIRST_DAY}
              max={LAST_DAY}
              pending={false}
              source={source}
              disabled={!online}
              quietOffline
              onSave={(target_date) => onOutcome(o.code, { target_date })}
            />
          </div>
        ) : (
          <p class="gd-acceptance">
            <Iso text={o.acceptance} />
          </p>
        )}
        <Facts>
          <Fact name="الإنجاز">{`${fmt.num(o.milestones_done)} من ${fmt.num(o.milestones_total)} محطة · ${fmt.ltr(pctOrDash(o.completion))}`}</Fact>
          {!local && (
            <Fact name="الموعد">
              <bdi>{fmt.day(o.target_date)}</bdi>
            </Fact>
          )}
        </Facts>
      </Card>
    );
  }
  if (target.kind === 'card') {
    const c = target.card;
    return (
      <Card title="البطاقة">
        <EditField
          kind="select"
          label="الحالة"
          value={c.status}
          options={[...new Set([...(c.status ? [c.status] : []), ...statuses])].map((s) => ({ value: s, label: s }))}
          pending={c.pending.includes('status')}
          source={source}
          disabled={!online}
          onSave={(status) => onStatus(c, status)}
        />
        {local && (
          <div class="gd-fields">
            <EditField kind="text" label="العنوان" value={c.title} maxLength={200} pending={false} source={source} disabled={!online} quietOffline onSave={(title) => onCard(c, { title })} />
            <EditField
              kind="date"
              label="الموعد المستهدف"
              value={c.target_date}
              min={FIRST_DAY}
              max={LAST_DAY}
              pending={false}
              source={source}
              disabled={!online}
              quietOffline
              onSave={(target_date) => onCard(c, { target_date })}
            />
            <EditField kind="text" label="الخطوة التالية" value={c.next_step} maxLength={2000} pending={false} source={source} disabled={!online} quietOffline onSave={(next_step) => onCard(c, { next_step })} />
            <EditField kind="text" label="السبب" value={c.why ?? null} maxLength={2000} pending={false} source={source} disabled={!online} quietOffline onSave={(why) => onCard(c, { why })} />
          </div>
        )}
        <Facts>
          {!local && <Fact name="الموعد المستهدف">{c.target_date === null ? DASH : <bdi>{fmt.day(c.target_date)}</bdi>}</Fact>}
          {!local && <Fact name="الخطوة التالية">{c.next_step ?? DASH}</Fact>}
          <Fact name="المحطات">{`${fmt.num(c.milestones_done)} من ${fmt.num(c.milestones_total)}`}</Fact>
        </Facts>
      </Card>
    );
  }
  const m = target.milestone;
  return (
    <Card title="المحطة">
      {m.criterion && <p class="gd-acceptance">{m.criterion}</p>}
      <Facts>
        {target.outcome && (
          <Fact name="المخرج">
            <a href={`/goals/${encodeURIComponent(target.outcome.code)}`}>
              <Code code={target.outcome.code} /> {target.outcome.title}
            </a>
          </Fact>
        )}
        {target.cards.length > 0 && (
          <Fact name="البطاقات">
            {target.cards.map((c, i) => (
              <span key={c.page_id}>
                {i > 0 && '، '}
                <a href={`/goals/${encodeURIComponent(c.page_id)}`}>{c.title}</a>
              </span>
            ))}
          </Fact>
        )}
      </Facts>
    </Card>
  );
}

/** The habits that serve the goal: those of an outcome or a card as the plan lists them, and for a
 *  milestone those whose own link names it. */
function linkedOf(target: GoalTarget, items: HabitTodayItem[]): LinkedHabit[] {
  if (target.kind === 'outcome') return target.outcome.habits;
  if (target.kind === 'card') return target.card.habits;
  return items
    .filter((i) => i.habit.goal_ref === target.ref)
    .map((i) => ({ code: i.habit.code, title_ar: i.habit.title_ar, adherence: null, total_done: null }));
}

/** The indicator the server computed for an outcome or a card; a milestone has none. */
function indicatorOfTarget(target: GoalTarget) {
  if (target.kind === 'outcome') return target.outcome.indicator;
  if (target.kind === 'card') return target.card.indicator;
  return undefined;
}

export interface GoalDetailProps {
  /** Filled in by the router from `/goals/:ref`: an outcome code, a card or a milestone page. */
  params?: { ref?: string };
}

/** One page per reference: moving to another goal from a link on this page starts it anew. */
export default function GoalDetailPage(props: GoalDetailProps) {
  return <GoalDetail key={props.params?.ref ?? ''} {...props} />;
}

function GoalDetail({ params }: GoalDetailProps) {
  const ref = params?.ref ?? '';
  const goals = useEditableGoals();
  const online = useOnline();
  const today = useToday();
  const { pace, refresh: refreshPace } = usePace(ref);
  const source = goals.source;
  const known = goals.data !== undefined;
  const [creating, setCreating] = useState<NewGoalKind | null>(null);
  const tasks = useGoalTasks(ref);
  const habits = useHabitsToday('all');
  const note = useLogNote(habits);
  const stored = useIndicators();

  const data = goals.data;
  const target = data === undefined ? undefined : resolveGoal(data, ref);
  const missing = data !== undefined && target === undefined;
  const titles = useMemo(() => (target === undefined ? new Map<string, string>() : titlesOf(target)), [target]);
  // A local change can name the outcome itself (by its code).
  const changeTitles = useMemo(() => {
    const all = new Map(titles);
    if (target?.kind === 'outcome') all.set(target.outcome.code, target.outcome.title);
    return all;
  }, [titles, target]);
  // Each source has its own log: the mirror's pending edits, or the local plan's changes. The
  // server pages the logs, so a goal asks for its own pages and targets and no others (R-handover M-14).
  const editScope = useMemo(() => ({ key: ref, ids: [...titles.keys()].sort(byCodeUnit) }), [ref, titles]);
  const changeScope = useMemo(() => ({ key: ref, ids: [...changeTitles.keys()].sort(byCodeUnit) }), [ref, changeTitles]);
  const edits = useGoalEdits(known && target !== undefined && source === 'mirror', editScope);
  const changes = useGoalChanges(known && target !== undefined && source === 'local', changeScope);
  const mine = useMemo(() => (edits.items ?? []).filter((e) => titles.has(e.page_id)), [edits.items, titles]);
  const myChanges = useMemo(() => (changes.items ?? []).filter((c) => changeTitles.has(c.target_id)), [changes.items, changeTitles]);
  const statuses = useMemo(() => [...new Set((data?.cards ?? []).map((c) => c.status).filter((s): s is string => !!s))], [data]);

  // One source for every number: after an edit the plan (the summary), the pace and the log are read
  // again, so the row, the summary and the pace line always say the same.
  // allSettled: a reading that fails leaves what is on screen (each one says so itself), and never an unhandled rejection
  const reread = (): Promise<unknown> => Promise.allSettled([goals.refetch(), refreshPace(), source === 'local' ? changes.refresh() : edits.refresh()]);
  const editMilestoneOf = async (m: MilestoneFull, change: MilestoneEditInput): Promise<void> => {
    goals.replaceMilestone(await editMilestone(m.page_id, change));
    void reread();
  };
  const editStatus = async (card: CardFull, status: string): Promise<void> => {
    goals.replaceCard(await editCard(card.page_id, { status }));
    void reread();
  };
  const editCardField = async (card: CardFull, patch: CardEdit): Promise<void> => {
    goals.replaceCard(await editCard(card.page_id, patch));
    void reread();
  };
  const editOutcomeField = async (code: string, patch: OutcomePatch): Promise<void> => {
    await editOutcome(code, patch);
    // the answer is the outcome's own row, not the plan's: the plan is read again before the field closes
    await reread();
  };
  const undo = async (change: GoalChangeOut): Promise<void> => {
    await undoChange(change.id);
    // the old value is back: the plan, the pace and the log say which
    await reread();
  };
  const cancel = async (edit: GoalEditOut): Promise<void> => {
    await cancelEdit(edit.id);
    // the shown value goes back to the base value: the plan says which that is
    await reread();
  };
  const redo = async (edit: GoalEditOut): Promise<void> => {
    const row = await redoEdit(edit);
    if ('due_date' in row) goals.replaceMilestone(row);
    else goals.replaceCard(row);
    await reread();
  };

  const title = target === undefined ? 'تفاصيل الهدف' : titleOf(target);
  // An outcome and a card have an indicator (the server computes it); a milestone has none.
  const indicatorOf = target === undefined ? undefined : indicatorOfTarget(target);
  const href = target === undefined ? undefined : habitHref(target, pace);
  const state = goals.state;

  return (
    <>
      <div class="gd-head">
        <h1>{title}</h1>
        {target?.kind === 'outcome' && (
          <Badge>
            <Code code={target.outcome.code} />
          </Badge>
        )}
      </div>
      <StateFrame
        state={state}
        stale={goals.stale}
        empty={missing}
        emptyText="لا هدف بهذا المعرّف."
        emptyAction={
          <a class="btn btn-quiet" href="/goals">
            الأهداف
          </a>
        }
        onRetry={() => {
          goals.reload();
          if (source === 'local') changes.reload();
          else edits.reload();
          tasks.reload();
        }}
        skeleton={<DetailSkeleton />}
      >
        {target !== undefined && (
          <>
            <div class="gd-actions">
              {href !== undefined ? (
                <a class="btn btn-primary" href={href}>
                  عادة من هذا الهدف
                </a>
              ) : (
                <p class="gd-none">لا محطة مفتوحة ولا بطاقة لبدء عادة منها</p>
              )}
              <a class="btn btn-quiet" href={`/focus?goal=${encodeURIComponent(ref)}`}>
                بدء تركيز
              </a>
              {source === 'local' && target.kind !== 'milestone' && (
                <Button aria-haspopup="dialog" onClick={() => setCreating('milestone')}>
                  محطة جديدة
                </Button>
              )}
              {source === 'local' && target.kind === 'outcome' && (
                <Button aria-haspopup="dialog" onClick={() => setCreating('card')}>
                  بطاقة جديدة
                </Button>
              )}
            </div>
            <div class="page-cols">
              <div class="gd-col">
                {indicatorOf !== undefined && (
                  <IndicatorPanel
                    subject={{ kind: 'goal', ref: target.ref, title }}
                    view={goalIndicatorView(indicatorOf)}
                    display={indicatorOf.display}
                    online={online}
                    goal={indicatorOf}
                    config={stored.get('goal', target.ref)}
                    onChanged={() => {
                      void goals.refetch();
                      stored.query.reload();
                    }}
                  />
                )}
                <Summary
                  target={target}
                  online={online}
                  source={source}
                  statuses={statuses}
                  onStatus={editStatus}
                  onCard={editCardField}
                  onOutcome={editOutcomeField}
                />
                {pace != null && <PaceCard pace={pace} />}
                <Card title="المحطات">
                  <MilestoneList
                    milestones={milestonesOf(target)}
                    today={today}
                    online={online}
                    linked={target.kind !== 'milestone'}
                    source={source}
                    onEdit={editMilestoneOf}
                  />
                </Card>
              </div>
              <div class="gd-col">
                <Card title="العادات المرتبطة">
                  <LinkedHabits
                    habits={linkedOf(target, habits.items)}
                    items={habits.items}
                    newHabitHref={href}
                    onTick={(code) => void habits.tick(code)}
                    onAdd={(code, step) => void habits.add(code, step)}
                  />
                </Card>
                <Card title="المهام">
                  <TaskList tasks={tasks} online={online} />
                </Card>
                <Card title="سجل التعديلات">
                  {source === 'local' ? (
                    <ChangeLog items={changes.items === undefined ? undefined : myChanges} state={changes.state} titles={changeTitles} online={online} onUndo={undo} />
                  ) : (
                    <EditLog items={edits.items === undefined ? undefined : mine} all={edits.items} state={edits.state} titles={titles} online={online} onCancel={cancel} onRedo={redo} />
                  )}
                </Card>
              </div>
            </div>
          </>
        )}
      </StateFrame>
      {source === 'local' && target !== undefined && target.kind !== 'milestone' && (
        <NewGoalDialog
          kind={creating}
          outcomes={data?.outcomes ?? []}
          outcomeCode={target.kind === 'outcome' ? target.outcome.code : (target.card.outcome_codes[0] ?? null)}
          cardPageId={target.kind === 'card' && creating === 'milestone' ? target.card.page_id : undefined}
          online={online}
          onClose={() => setCreating(null)}
          onCreated={() => reread().then(() => undefined)}
        />
      )}
      <Toast message={note.message} action={note.action} onDismiss={note.message ? note.dismiss : undefined} />
    </>
  );
}
