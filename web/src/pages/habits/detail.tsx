import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { getWeekStart } from '../../lib/calendar';
import { Heatmap } from '../../charts/Heatmap';
import { ProgressBar } from '../../charts/ProgressBar';
import { WeekBars } from '../../charts/WeekBars';
import { combine } from '../../data/combine';
import { toDomainLogs } from '../../data/pending';
import { useQuery } from '../../data/query';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import { useGoals, useOnline } from '../../goals/data';
import { cycleLengthOf } from '../../goals/horizons';
import { amount, challengeText, lateWord, PERIOD_WORD, periodsText } from '../../habits/amount';
import { abstainNote } from '../../habits/HabitRow';
import { fetchHabitProgress, type ProgressOut, progressQueryKey } from '../../habits/progress';
import { restCandidates } from '../../habits/rest-day';
import { OFFLINE_MESSAGE, setHabitActive } from '../../habits/save';
import { type HabitTodayItem, useHabitsToday } from '../../habits/useHabitsToday';
import { IndicatorPanel } from '../../indicators/IndicatorPanel';
import { useIndicators } from '../../indicators/data';
import { fmt } from '../../lib/format';
import { onPersonChange, type ScopeTicket, scopeTicket, ticketHolds } from '../../sync/scope';
import { habitIndicator } from '../../progress/indicator';
import type { HabitState } from '../../progress/state';
import { LinkButton } from '../home/LinkButton';
import { Badge } from '../../ui/Badge';
import { goalOf, PlanCard, TodayCard } from './detail-parts';
import { LogCard } from './LogCard';
import { PatternsCard } from './PatternsCard';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { FavoriteToggle } from '../../ui/FavoriteToggle';
import { Segmented } from '../../ui/Segmented';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast, type ToastProps } from '../../ui/Toast';
import { useLogNote } from '../home/useLogNote';
import type { HabitLogOut } from '../../data/pending';
import { NotesThreadMount } from '../../notes-thread';
import type { PinnedNote } from '../../notes-thread/NotesThread';
import { dayStates, gridStart, periodMarks } from './dayStates';
import { HabitYearGrid } from './HabitYearGrid';
import { PeriodMarks } from './PeriodMarks';
import { VotesCount } from './VotesCount';
import { achievementsKey, loadAchievements } from './achievements/data';
import { HabitAchievementsView } from './achievements/HabitAchievementsCard';
import './habits.css';

const ANCHOR = { after_wake: 'بعد الاستيقاظ', free: 'خلال اليوم', before_sleep: 'قبل النوم' } as const;
// Bit 0 is Sunday, bit 6 is Saturday (the reminders' days_mask).
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] as const;
const ALL_DAYS = 0b1111111;

/** What a state is called on the page (design 9.1); an active habit needs no word. */
function stateBadge(item: HabitTodayItem): { text: ComponentChildren; late: boolean } | undefined {
  const words: Record<HabitState, ComponentChildren | undefined> = {
    archived: 'مؤرشفة',
    upcoming: `تبدأ في ${fmt.day(item.habit.start_day)}`,
    ended: 'انتهت مدتها',
    done: 'تحقق هدف الفترة',
    late: lateWord(item.habit.period),
    active: undefined,
  };
  const text = words[item.state];
  return text === undefined ? undefined : { text, late: item.state === 'late' };
}

/** What to know about the grid, said once under it. */
function gridNoteOf(habit: HabitTodayItem['habit']): string | undefined {
  if (habit.polarity === 'abstain') return undefined;
  if (habit.period === 'day') return 'اليوم يظهر «لا تسجيل» حتى يُسجَّل.';
  return `العادة ${habit.period === 'week' ? 'الأسبوعية' : 'الشهرية'} يُحكم عليها بفترتها كلها لا بأيامها، فاليوم بلا تسجيل ليس تفويتاً.`;
}

type Part = 'overview' | 'log' | 'plan';

/** The three parts of the page on a phone (§3.6): «نظرة», «السجل والملاحظات», «الخطة». */
const PARTS: readonly { value: Part; label: string }[] = [
  { value: 'overview', label: 'نظرة' },
  { value: 'log', label: 'السجل والملاحظات' },
  { value: 'plan', label: 'الخطة' },
];

function reminderDays(mask: number): string {
  if (mask === ALL_DAYS) return 'كل يوم';
  return WEEKDAYS.filter((_, bit) => (mask >> bit) & 1).join('، ');
}

function DetailSkeleton() {
  return (
    <div class="page-cols">
      <div class="detail-col">
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="30%" />
          <Skeleton round blockSize="120px" inlineSize="120px" />
        </div>
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
          <Skeleton blockSize="120px" />
        </div>
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
          <Skeleton blockSize="200px" />
        </div>
      </div>
      <div class="detail-col">
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
          <Skeleton />
          <Skeleton inlineSize="70%" />
        </div>
        <div class="card">
          <Skeleton blockSize="var(--fs-section)" inlineSize="40%" />
          <Skeleton />
          <Skeleton inlineSize="70%" />
        </div>
      </div>
    </div>
  );
}

const ARCHIVED_NOTE = 'أُرشفت العادة؛ لا تظهر في قائمة اليوم.';
const RESTORED_NOTE = 'أُعيدت العادة.';

/** Archive and unarchive (R-handover B-1). Reversible, so no confirmation: it is done at once, and the
 *  toast offers «تراجع». A system habit has none: the server takes only its anchor and reminders. */
function useArchive(code: string, reload: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ message: string; undo?: () => void } | null>(null);
  const set = async (active: boolean, offerUndo: boolean): Promise<void> => {
    setBusy(true);
    setError('');
    setDone(null);
    const problem = await setHabitActive(code, active);
    setBusy(false);
    if (problem !== '') {
      setError(problem);
      return;
    }
    reload();
    setDone({ message: active ? RESTORED_NOTE : ARCHIVED_NOTE, undo: offerUndo ? () => void set(!active, false) : undefined });
  };
  return { busy, error, done, set, dismiss: () => setDone(null) };
}

/** The notes written with this habit's logged days, oldest first: they stay above its notes thread. */
function loggedNotes(logs: readonly HabitLogOut[], code: string): PinnedNote[] {
  return logs
    // a rest's reason («يوم راحة: سفر») is said on its day in «السجل», not as a completion note
    .filter((log) => log.habit_code === code && log.note && log.status !== 'vacation')
    .map((log) => ({ day: log.day, text: log.note ?? '' }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

function ArchiveCard(props: { archived: boolean; online: boolean; busy: boolean; error: string; onSet(active: boolean): void }) {
  const { archived, online, busy, error, onSet } = props;
  return (
    <Card title="الأرشفة">
      <p class="detail-note">
        {archived
          ? 'العادة مؤرشفة: لا تظهر في قائمة اليوم، وسجلّها محفوظ.'
          : 'الأرشفة تُخفي العادة من قائمة اليوم وتحفظ سجلّها، ويمكن إعادتها في أي وقت.'}
      </p>
      <div class="detail-actions">
        <Button disabled={!online || busy} onClick={() => onSet(archived)}>
          {archived ? 'إعادة العادة' : 'أرشفة العادة'}
        </Button>
        {!online && <span class="detail-note">{OFFLINE_MESSAGE}</span>}
      </div>
      {error && (
        <p class="field-error" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

/** The first day of the current cycle, for a total over the cycle; none without the plan. */
function cycleStartOf(day: string, dayInCycle: number | null | undefined): string | null {
  return dayInCycle == null ? null : fromOrdinal(toOrdinal(day) - (dayInCycle - 1));
}

/** The length of the plan's cycle, once the goals and the plan are read. */
function cycleLengthFor(goals: Parameters<typeof cycleLengthOf>[0] | undefined, cycle: Parameters<typeof cycleLengthOf>[1] | null | undefined): number | undefined {
  return goals === undefined || cycle == null ? undefined : cycleLengthOf(goals, cycle);
}

/** A rest or a skip is neutral: it is not counted, and the chain stays. */
function restLineOf(item: HabitTodayItem | undefined): string | undefined {
  if (item?.statusToday === 'vacation') return 'يوم راحة اليوم: لا تُحسب، والسلسلة باقية.';
  if (item?.statusToday === 'skip') return 'متخطّاة اليوم: لا تُحسب، والسلسلة باقية.';
  return undefined;
}

/** A habit in force: not archived, ended or yet to start. */
const isInForce = (item: HabitTodayItem | undefined): item is HabitTodayItem =>
  item !== undefined && item.state !== 'archived' && item.state !== 'ended' && item.state !== 'upcoming';

/** «المرسى والتذكيرات»: the anchor, then the reminders or the way to add one. */
function RemindersCard({ habit }: { habit: HabitTodayItem['habit'] }) {
  return (
    <Card title="المرسى والتذكيرات">
      <p class="detail-anchor">{ANCHOR[habit.anchor]}</p>
      {habit.reminders.length === 0 ? (
        <>
          <p class="detail-note">لا تذكيرات.</p>
          <LinkButton href={`/habits/${encodeURIComponent(habit.code)}/edit`}>إضافة تذكير</LinkButton>
        </>
      ) : (
        <ul class="reminders">
          {habit.reminders.map((r) => (
            <li key={`${r.time}-${r.days_mask}`}>{`${r.time} · ${reminderDays(r.days_mask)}`}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The title line under the heading: the habit's reason, the goal it serves by its title (never its raw code,
 *  V3-08) and the badge of its state. */
function DetailMeta({ item, goalTitle }: { item: HabitTodayItem; goalTitle: string | null }) {
  const badge = stateBadge(item);
  return (
    <div class="detail-meta">
      {item.habit.identity_text && <p class="detail-identity">{item.habit.identity_text}</p>}
      <p class="detail-badges">
        {goalTitle && <Badge>{goalTitle}</Badge>}
        {badge && <Badge tone={badge.late ? 'late' : 'neutral'}>{badge.text}</Badge>}
      </p>
    </div>
  );
}

/** «التقدّم»: the current period (or today, for an abstain habit), then the streak when «إنجازاتي» cannot be read,
 *  the adherence and the challenge. */
function ProgressFacts({ item, indicators, showStreak }: { item: HabitTodayItem; indicators: ProgressOut; showStreak: boolean }) {
  const { habit } = item;
  const abstain = habit.polarity === 'abstain';
  const current = abstain
    ? abstainNote(item, { dated: false })
    : `${fmt.num(item.progress.done)} من ${amount(item.progress.target, habit.kind === 'boolean' ? '' : habit.unit, 'after')} ${PERIOD_WORD[habit.period]}`;
  return (
    <Card title="التقدّم">
      <dl class="facts">
        <div>
          <dt>{abstain ? 'اليوم' : 'الفترة الحالية'}</dt>
          <dd>{current}</dd>
        </div>
        {/* the kept streak is the one streak of the page: no second «السلسلة الحالية» here */}
        {showStreak && (
          <div>
            <dt>السلسلة الحالية</dt>
            <dd>{periodsText(indicators.streak, habit.period)}</dd>
          </div>
        )}
        {indicators.adherence !== null && (
          <div>
            <dt>الالتزام</dt>
            <dd>{fmt.pct(indicators.adherence)}</dd>
          </div>
        )}
        {indicators.challenge && (
          <div>
            <dt>التحدّي</dt>
            <dd>{challengeText(indicators.challenge, habit.period)}</dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

export interface HabitDetailProps {
  /** Filled in by the router from `/habits/:code`. */
  params?: { code?: string };
}

export default function HabitDetailPage({ params }: HabitDetailProps) {
  const code = params?.code ?? '';
  const habits = useHabitsToday('all');
  // The server's indicators for a habit: its strength, the last periods, the total. A habit it does
  // not know answers 404, which is «no such habit», not an error.
  const progress = useQuery<ProgressOut | null>(progressQueryKey(code, habits.day), (signal) => fetchHabitProgress(code, signal));
  const note = useLogNote(habits);
  const stored = useIndicators();
  const online = useOnline();
  const goals = useGoals();
  // V2-P9: the kept streak (with the rest day and the grace days) is the habit's one streak. The
  // streak of `/progress` (the same kept number since V2-F9) stands in for it in «التقدّم» only when
  // «إنجازاتي» cannot be read, never while it is read (no number that shows and goes); the card and
  // the page share this one read.
  const kept = useQuery(achievementsKey, loadAchievements);
  const showProgressStreak = kept.data === undefined && kept.state === 'error';
  const { state, stale } = combine(habits, progress);
  const logDismiss = note.message ? note.dismiss : undefined;
  const archive = useArchive(code, () => {
    habits.reload();
    progress.reload();
  });

  const item = habits.items.find((i) => i.habit.code === code);
  const indicators = progress.data ?? undefined;
  const config = stored.get('habit', code);
  // The first day of the current cycle, for a total over the cycle.
  const cycleStart = cycleStartOf(habits.day, habits.today?.plan.day_in_cycle);
  const missing = state === 'ready' && (item === undefined || indicators === undefined);
  const habit = item?.habit;
  // The grid is the whole cycle, as long as the plan says it is (57 days for the first): the same
  // number the home and goals pages give. Without the plan it is the 56 days of the default.
  const plan = habits.today?.plan;
  const cycleLength = cycleLengthFor(goals.data, plan?.cycle);
  const grid = gridStart(habits.day, plan?.day_in_cycle, cycleLength);
  const gridNote = habit && gridNoteOf(habit);
  const restLine = restLineOf(item);
  const inForce = isInForce(item);
  // Not on a day the habit is not scheduled, as on the list.
  const live = inForce && item.dueToday;
  // A rest day covers a habit that holds nothing today, as on the board: the server keeps one log per habit and
  // day, so a rest made over a done, partly logged or skipped day would replace it.
  const canRest = item !== undefined && restCandidates([item]).length === 1;
  const goalTitle = habit ? goalOf(habit, goals.data) : null;
  const reread = (): void => {
    habits.reload();
    progress.reload();
    kept.reload();
  };
  // A missed day just logged: said in the page's toast, with «تراجع» while it waits in the outbox.
  // Its «تراجع» always carries the ticket of the person who logged it: one without the other cannot be made.
  const [missed, setMissed] = useState<{ message: string; undo?: { eventId: string; ticket: ScopeTicket } } | null>(null);
  // Its «تراجع» is the person's who logged it: a change of person drops it (SEC-7).
  useEffect(() => onPersonChange(() => setMissed(null)), []);
  // The part shown on a phone (A5-82); the two columns of a wide page show all three.
  const [part, setPart] = useState<Part>('overview');
  // A log made since (a tick, a skip, a rest) has its own note: the missed day's goes.
  useEffect(() => {
    if (habits.last) setMissed(null);
  }, [habits.last]);
  const undoMissed = async (undo: { eventId: string; ticket: ScopeTicket }): Promise<void> => {
    if (!ticketHolds(undo.ticket)) {
      setMissed(null);
      return;
    }
    const taken = await habits.undo(undo.eventId);
    // the person may have changed during the undo: their page says nothing of it
    if (!ticketHolds(undo.ticket)) {
      setMissed(null);
      return;
    }
    setMissed(taken ? null : { message: 'أُرسل التسجيل؛ التصحيح بتسجيل ذلك اليوم من جديد' });
    habits.reload();
  };

  // One live region: the note of an archive, else of a missed day, else of a log.
  const toastOf = (): ToastProps => {
    const done = archive.done;
    if (done) return { message: done.message, action: done.undo && { label: 'تراجع', onAction: done.undo }, onDismiss: archive.dismiss };
    if (missed) {
      const { undo } = missed;
      const action = undo === undefined ? undefined : { label: 'تراجع', onAction: () => void undoMissed(undo) };
      return { message: missed.message, action, onDismiss: () => setMissed(null) };
    }
    return { message: note.message, action: note.action, onDismiss: logDismiss };
  };

  return (
    <>
      <div class="habits-head">
        <h1>{habit?.title_ar ?? 'تفاصيل العادة'}</h1>
        {habit && (
          <div class="habits-head-end">
            <a class="btn btn-primary" href={`/habits/${encodeURIComponent(habit.code)}/edit`}>
              تعديل
            </a>
            <FavoriteToggle kind="habit" itemRef={habit.code} title={habit.title_ar} />
          </div>
        )}
      </div>
      <StateFrame
        state={state}
        stale={stale}
        empty={missing}
        emptyText="لا توجد عادة بهذا الرمز."
        emptyAction={
          <a class="btn btn-quiet" href="/habits">
            العادات
          </a>
        }
        onRetry={() => {
          habits.reload();
          progress.reload();
        }}
        skeleton={<DetailSkeleton />}
      >
        {habit && item && indicators && (
          <div class="detail-page" data-show={part}>
            <DetailMeta item={item} goalTitle={goalTitle} />
            {/* on a phone one part at a time (A5-82): the two columns show them all and hide this switch */}
            <div class="detail-parts">
              <Segmented<Part> label="القسم" options={PARTS} value={part} onChange={(value) => setPart(value)} />
            </div>
            <div class="page-cols">
              <div class="detail-col">
                <div class="detail-part" data-part="overview">
                  <TodayCard
                    item={item}
                    live={live}
                    canRest={canRest}
                    restLine={restLine}
                    onTick={() => void habits.tick(habit.code)}
                    onAdd={(step) => void habits.add(habit.code, step)}
                    onUntick={() => note.untick(habit.code)}
                    onSkip={() => void habits.skip(habit.code)}
                    onRest={() => void habits.vacation(habit.code)}
                  />
                  <IndicatorPanel
                    subject={{ kind: 'habit', ref: habit.code, title: habit.title_ar }}
                    view={habitIndicator(
                      habit,
                      toDomainLogs(habits.logs, habit.code),
                      config,
                      habits.day,
                      getWeekStart(),
                      indicators.strength,
                      cycleStart,
                    )}
                    display={config?.display ?? 'ring'}
                    online={online}
                    habit={habit}
                    config={config}
                    onChanged={() => {
                      habits.reload();
                      stored.query.reload();
                    }}
                  />
                  <Card title="درجة القوة" class="strength-card">
                    {/* a plain number and a bar (prototype V3-00): the page's one ring is in «اليوم» */}
                    <p class="strength-figure">{fmt.num(Math.round(indicators.strength * 100))}</p>
                    <ProgressBar value={indicators.strength} label="درجة القوة" />
                    <p class="strength-note">لا تُصفَّر: يوم فائت يخفضها قليلاً ولا يمحو ما بُني.</p>
                  </Card>
                  <ProgressFacts item={item} indicators={indicators} showStreak={showProgressStreak} />
                  {habit.polarity !== 'abstain' && <PatternsCard habit={habit} logs={habits.logs} today={habits.day} cycleFirst={grid.first} />}
                  <Card title="آخر 8 فترات">
                    <WeekBars
                      label="نسبة إنجاز آخر 8 فترات"
                      values={indicators.last_8_periods.map((v) => Math.round(v * 100))}
                      slots={8}
                    />
                    <p class="bars-axis" aria-hidden="true">
                      <span>الأقدم</span>
                      <span>الأحدث</span>
                    </p>
                  </Card>
                  <Card title={grid.cycle ? 'أيام الدورة' : 'آخر 56 يوماً'}>
                    <Heatmap label={grid.cycle ? 'أيام الدورة' : 'آخر 56 يوماً'} days={dayStates(habit, habits.logs, grid.first, habits.day, grid.days)} />
                    {habit.period !== 'day' && (
                      <PeriodMarks period={habit.period} marks={periodMarks(habit, habits.logs, grid.first, habits.day)} />
                    )}
                    {gridNote && <p class="detail-note">{gridNote}</p>}
                  </Card>
                </div>
              </div>
              <div class="detail-col">
                {/* the year opens the second column, so on a wide screen it is in the first view (prototype V3-00) */}
                <div class="detail-part" data-part="overview">
                  <HabitYearGrid habit={habit} today={habits.day} recent={habits.logs} />
                </div>
                <div class="detail-part" data-part="log">
                  <LogCard
                    habit={habit}
                    logs={habits.logs}
                    today={habits.day}
                    inForce={inForce}
                    onLog={async (input) => {
                      // the person this log is for, taken by this save alone and checked before its note (SEC-7)
                      const ticket = scopeTicket();
                      const eventId = await habits.logPast(habit.code, input, ticket);
                      if (eventId !== null && ticketHolds(ticket)) {
                        setMissed({ message: `سُجّل ${fmt.day(input.day)}: ${habit.title_ar}`, undo: { eventId, ticket } });
                        habits.reload();
                      }
                      return eventId;
                    }}
                  />
                </div>
                <div class="detail-part" data-part="plan">
                  <PlanCard habit={habit} goals={goals.data} online={online} onSaved={reread} />
                  <RemindersCard habit={habit} />
                </div>
                <div class="detail-part" data-part="log">
                  <NotesThreadMount
                    kind="habit"
                    item={habit.code}
                    pinned={loggedNotes(habits.logs, habit.code)}
                  />
                </div>
                <div class="detail-part" data-part="overview">
                  <VotesCount habit={habit} total={indicators.total_done} />
                  <HabitAchievementsView
                    query={kept}
                    code={habit.code}
                    abstain={habit.polarity === 'abstain'}
                    rest={habit.polarity !== 'abstain' && habit.schedule_kind === 'every_day'}
                    reason={habit.identity_text}
                  />
                </div>
                <div class="detail-part" data-part="plan">
                  {!habit.system && (
                    <ArchiveCard
                      archived={!habit.active}
                      online={online}
                      busy={archive.busy}
                      error={archive.error}
                      onSet={(active) => void archive.set(active, !active)}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </StateFrame>
      {/* One live region, kept mounted: the note of an archive, else of a missed day, else of a log. */}
      <Toast {...toastOf()} />
    </>
  );
}
