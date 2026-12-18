import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { PaceLine, paceNum, shownEnd } from '../../charts/PaceLine';
import { mayAct, scopeFetch, ticketHolds } from '../../data/cache';
import { useToday } from '../../goals/data';
import { useOnline } from '../../lib/use-online';
import {
  CHANGED_SINCE,
  currentLink,
  EditError,
  editCard,
  editMilestone,
  editOutcome,
  FAILED_MESSAGE,
  linkHabit,
  undoChange,
  useGoalChanges,
} from '../../goals/edits';
import { useEditableGoals } from '../../goals/editable';
import { usePace } from '../../goals/pace';
import { useGoalTasks } from '../../goals/tasks';
import { resolveGoal, titleOf, type GoalTarget } from '../../goals/target';
import { habitHref, milestonesOf, titlesOf } from '../../goals/target-page';
import type { CardFull, CardPatch, GoalChangeOut, MilestoneFull, OutcomePatch, PaceOut } from '../../goals/types';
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
import { FavoriteToggle } from '../../ui/FavoriteToggle';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { onPersonChange } from '../../sync/scope';
import { Toast } from '../../ui/Toast';
import { useLogNote } from '../home/useLogNote';
import { EditField } from './EditField';
import { ChangeLog } from './ChangeLog';
import type { LinkedHabit } from './LinkedHabits';
import { MilestoneList, type MilestoneEditInput } from './MilestoneList';
import { type NewGoalKind, NewGoalDialog } from './NewGoalDialog';
import { RollupHero } from './RollupHero';
import { type LinkedChange, UnderGoal } from './UnderGoal';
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
      {pace.on_pace === false && <Badge tone="late">دون الوتيرة المتوقعة</Badge>}
    </Card>
  );
}

function Summary({
  target,
  online,
  statuses,
  onCard,
  onOutcome,
}: {
  target: GoalTarget;
  online: boolean;
  statuses: string[];
  /** A field of a card (written at once). */
  onCard(card: CardFull, patch: CardPatch): Promise<void>;
  /** A field of an outcome (written at once). */
  onOutcome(code: string, patch: OutcomePatch): Promise<void>;
}) {
  if (target.kind === 'outcome') {
    const o = target.outcome;
    return (
      <Card title="الهدف">
        <div class="gd-fields">
          <EditField kind="text" label="العنوان" value={o.title} maxLength={200} disabled={!online} onSave={(title) => onOutcome(o.code, { title })} />
          <EditField kind="text" label="معيار القبول" value={o.acceptance} maxLength={2000} disabled={!online} quietOffline onSave={(acceptance) => onOutcome(o.code, { acceptance })} />
          <EditField kind="text" label="المسار" value={o.track} maxLength={200} disabled={!online} quietOffline onSave={(track) => onOutcome(o.code, { track })} />
          <EditField kind="text" label="الحالة" value={o.status} maxLength={100} disabled={!online} quietOffline onSave={(status) => onOutcome(o.code, { status })} />
          <EditField
            kind="date"
            label="الموعد"
            value={o.target_date}
            min={FIRST_DAY}
            max={LAST_DAY}
            disabled={!online}
            quietOffline
            onSave={(target_date) => onOutcome(o.code, { target_date })}
          />
        </div>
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
          disabled={!online}
          onSave={(status) => onCard(c, { status })}
        />
        <div class="gd-fields">
          <EditField kind="text" label="العنوان" value={c.title} maxLength={200} disabled={!online} quietOffline onSave={(title) => onCard(c, { title })} />
          <EditField
            kind="date"
            label="الموعد المستهدف"
            value={c.target_date}
            min={FIRST_DAY}
            max={LAST_DAY}
            disabled={!online}
            quietOffline
            onSave={(target_date) => onCard(c, { target_date })}
          />
          <EditField kind="text" label="الخطوة التالية" value={c.next_step} maxLength={2000} disabled={!online} quietOffline onSave={(next_step) => onCard(c, { next_step })} />
          <EditField kind="text" label="السبب" value={c.why ?? null} maxLength={2000} disabled={!online} quietOffline onSave={(why) => onCard(c, { why })} />
        </div>
        <Facts>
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
              {target.outcome.title}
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

/** The page's note about a habit just linked: moved from another goal, linked from none, or why «تراجع» failed. */
function linkMessage(note: LinkedChange | string | null): string {
  if (note === null) return '';
  if (typeof note === 'string') return note;
  return note.moved ? 'نُقلت العادة إلى هذا الهدف:' : 'رُبطت العادة بالهدف:';
}

/** How «تراجع» of a link ended: the old link is back, nothing is said (the person changed), or what the page says. */
type LinkUndo = 'undone' | 'silent' | { say: string };

/** «تراجع» after a link: the habit goes back to where it was (both fields, as the link sent them), only while it still
 *  has the link the page set; a link changed since (another tab, another device) is not written over. Both requests
 *  belong to the person who made the link (SEC-7): nothing is read or written for anyone else, and the read and the
 *  write go out with the one `fetch` taken for that person. */
async function undoLink(change: LinkedChange): Promise<LinkUndo> {
  // the page belongs to a person no longer in force here (another tab changed it): it says so, as any edit does
  if (!mayAct()) return { say: FAILED_MESSAGE };
  // a change of person in this tab: the note was theirs, and this page now says nothing of it
  if (!ticketHolds(change.ticket)) return 'silent';
  const fetch = scopeFetch();
  try {
    const now = await currentLink(change.code, fetch);
    if (!ticketHolds(change.ticket)) return 'silent';
    const stillSet = now?.goal_ref === change.set.goal_ref && now.outcome === change.set.outcome;
    if (!stillSet) return { say: CHANGED_SINCE };
    await linkHabit(change.code, change.previous, fetch);
  } catch (failure: unknown) {
    if (!ticketHolds(change.ticket)) return 'silent';
    return { say: failure instanceof EditError && failure.message ? failure.message : FAILED_MESSAGE };
  }
  return ticketHolds(change.ticket) ? 'undone' : 'silent';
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
  const known = goals.data !== undefined;
  const [creating, setCreating] = useState<NewGoalKind | null>(null);
  // a habit just linked from «تحت هذا الهدف», said in the page's note with «تراجع»; or why the undo failed
  const [linkedNote, setLinkedNote] = useState<LinkedChange | string | null>(null);
  // the note and its «تراجع» belong to the person who made the link: they go with them (SEC-7)
  useEffect(() => onPersonChange(() => setLinkedNote(null)), []);
  const tasks = useGoalTasks(ref);
  const habits = useHabitsToday('all');
  const note = useLogNote(habits);
  const stored = useIndicators();

  const data = goals.data;
  const target = data === undefined ? undefined : resolveGoal(data, ref);
  const missing = data !== undefined && target === undefined;
  const titles = useMemo(() => (target === undefined ? new Map<string, string>() : titlesOf(target)), [target]);
  // A change can name the outcome itself (by its code).
  const changeTitles = useMemo(() => {
    const all = new Map(titles);
    if (target?.kind === 'outcome') all.set(target.outcome.code, target.outcome.title);
    return all;
  }, [titles, target]);
  // The log of changes. The server pages it, so a goal asks for its own pages and targets and no others
  // (R-handover M-14).
  const changeScope = useMemo(() => ({ key: ref, ids: [...changeTitles.keys()].sort(byCodeUnit) }), [ref, changeTitles]);
  const changes = useGoalChanges(known && target !== undefined, changeScope);
  const myChanges = useMemo(() => (changes.items ?? []).filter((c) => changeTitles.has(c.target_id)), [changes.items, changeTitles]);
  const statuses = useMemo(() => [...new Set((data?.cards ?? []).map((c) => c.status).filter((s): s is string => !!s))], [data]);

  // One source for every number: after an edit the plan (the summary), the pace and the log are read
  // again, so the row, the summary and the pace line always say the same.
  // allSettled: a reading that fails leaves what is on screen (each one says so itself), and never an unhandled rejection
  const reread = (): Promise<unknown> => Promise.allSettled([goals.refetch(), refreshPace(), changes.refresh()]);
  const editMilestoneOf = async (m: MilestoneFull, change: MilestoneEditInput): Promise<void> => {
    goals.replaceMilestone(await editMilestone(m.page_id, change));
    void reread();
  };
  const editCardField = async (card: CardFull, patch: CardPatch): Promise<void> => {
    goals.replaceCard(await editCard(card.page_id, patch));
    void reread();
  };
  const editOutcomeField = async (code: string, patch: OutcomePatch): Promise<void> => {
    await editOutcome(code, patch);
    // the answer is the outcome's own row, not the plan's: the plan is read again before the field closes
    await reread();
  };
  const unlink = async (change: LinkedChange): Promise<void> => {
    setLinkedNote(null);
    const result = await undoLink(change);
    if (result === 'silent') return;
    if (result !== 'undone') {
      setLinkedNote(result.say);
      return;
    }
    await Promise.allSettled([goals.refetch()]);
    habits.reload();
  };
  const undo = async (change: GoalChangeOut): Promise<void> => {
    await undoChange(change.id);
    // the old value is back: the plan, the pace and the log say which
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
          changes.reload();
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
              {target.kind !== 'milestone' && (
                <Button aria-haspopup="dialog" onClick={() => setCreating('milestone')}>
                  محطة جديدة
                </Button>
              )}
              {target.kind === 'outcome' && (
                <Button aria-haspopup="dialog" onClick={() => setCreating('card')}>
                  بطاقة جديدة
                </Button>
              )}
              {/* the last of the header's actions, so the primary action keeps the first Tab stop */}
              <FavoriteToggle kind="goal" itemRef={ref} title={title} />
            </div>
            {/* V3-07: two columns of 1.3 to 1 (3.7): the goal, what is under it and its milestones; then its pace,
                indicator and log */}
            <div class="page-cols gd-cols">
              <div class="gd-col">
                {target.kind === 'outcome' && <RollupHero outcome={target.outcome} cards={data?.cards ?? []} />}
                <Summary
                  target={target}
                  online={online}
                  statuses={statuses}
                  onCard={editCardField}
                  onOutcome={editOutcomeField}
                />
                <UnderGoal
                  target={target}
                  linked={linkedOf(target, habits.items)}
                  items={habits.items}
                  tasks={tasks}
                  plan={data}
                  online={online}
                  newHabitHref={href}
                  onTick={(code) => void habits.tick(code)}
                  onAdd={(code, step) => void habits.add(code, step)}
                  onLinked={async (change) => {
                    await Promise.allSettled([goals.refetch()]);
                    habits.reload();
                    setLinkedNote(change);
                  }}
                />
                <Card title="المحطات">
                  <MilestoneList
                    milestones={milestonesOf(target)}
                    today={today}
                    online={online}
                    linked={target.kind !== 'milestone'}
                    onEdit={editMilestoneOf}
                  />
                </Card>
              </div>
              <div class="gd-col">
                {pace != null && <PaceCard pace={pace} />}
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
                <Card title="سجل التعديلات">
                  <ChangeLog items={changes.items === undefined ? undefined : myChanges} state={changes.state} titles={changeTitles} online={online} onUndo={undo} />
                </Card>
              </div>
            </div>
          </>
        )}
      </StateFrame>
      {target !== undefined && target.kind !== 'milestone' && (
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
      {/* one toast (one live region): the note of a log, else the note of a habit just linked */}
      <Toast
        message={note.message || linkMessage(linkedNote)}
        subject={note.message || linkedNote === null || typeof linkedNote === 'string' ? undefined : linkedNote.title}
        action={
          note.message
            ? note.action
            : linkedNote !== null && typeof linkedNote !== 'string'
              ? { label: 'تراجع', onAction: () => void unlink(linkedNote) }
              : undefined
        }
        onDismiss={note.message ? note.dismiss : linkedNote === null ? undefined : () => setLinkedNote(null)}
      />
    </>
  );
}
