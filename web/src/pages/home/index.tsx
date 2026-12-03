/// <reference types="vite/client" />
import { useEffect, useMemo, useState } from 'preact/hooks';

import { getWeekStart } from '../../lib/calendar';
import { acceptInsight, type GroundedInsight } from '../../ai/guard';
import { combine } from '../../data/combine';
import { toDomainLogs } from '../../data/pending';
import { strength } from '../../domain/habits';
import { useFocusPlans, useFocusSessions, useStoredSession } from '../../focus/data';
import { focusTarget, minutesOn } from '../../focus/today';
import { useGoals } from '../../goals/data';
import { EmptyStart } from '../../habits/EmptyStart';
import { currentGroup } from '../../habits/groups';
import { habitSpecOf } from '../../habits/spec';
import { countsInRing, useHabitsToday } from '../../habits/useHabitsToday';
import { EVENING_FROM_HOUR, userHour } from '../../lib/day-part';
import { fmt } from '../../lib/format';
import { lateItems } from '../../progress/impact';
import { useShareHabits } from '../../shell/habits-share';
import { useQuickLogOpen } from '../../shell/overlays';
import { TWO_COLUMNS, useMedia, WIDE } from '../../shell/useMedia';
import { useSettings } from '../../settings/data';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Toast } from '../../ui/Toast';
import { DomainCards } from '../../goals/DomainCards';
import { cycleWords } from '../../goals/horizons';
import { DayCards } from './DayCards';
import { DaySummary, type SummaryInsight } from './DaySummary';
import { DueHabits } from './DueHabits';
import { HomeSkeleton } from './HomeSkeleton';
import { InstallCard } from './InstallCard';
import { markTicked } from './install';
import { LateSection } from './LateSection';
import { MissionCard } from './MissionCard';
import { NextStep } from './NextStep';
import { QuickAccess } from './QuickAccess';
import { TodayHero } from './TodayHero';
import { type DayEntries, useDayEntries } from './useDayEntries';
import { useLogNote } from './useLogNote';
import { useNow } from './useNow';
import './home.css';

/** What the home page is for, said to an account with no habit yet. */
const HOME_PURPOSE = 'الرئيسية تجمع ما يخصّ اليوم: عاداته وخطوته التالية. تبدأ بعادة واحدة صغيرة، ثم يظهر هنا ما يستحق اليوم.';

/** The two lines under the day summary, by `ai_checkin` (design 4.1): with `morning` the morning
 *  insight of `GET /v1/today` shows until the day is closed, and not after; with `evening` the saved
 *  evening review shows once the day is closed, and not before. Both are stored rows, so a row older
 *  than task 18 (no cards) still shows its words. One that breaks a limit is not shown. */
function summaryInsight(
  morning: GroundedInsight | null,
  entries: DayEntries,
  checkin: 'morning' | 'evening',
  maxLines: 1 | 2,
): SummaryInsight | null {
  const source =
    checkin === 'evening'
      ? entries.closed && entries.review ? { kicker: 'رؤية المساء', insight: entries.review } : null
      : !entries.closed && morning ? { kicker: 'رؤية الصباح', insight: morning } : null;
  if (!source) return null;
  const accepted = acceptInsight(source.insight, maxLines, { cardsOptional: true });
  if (accepted === null || accepted.lines.length === 0) return null;
  return {
    kicker: source.kicker,
    lines: accepted.lines,
    question: accepted.question,
    sourceCount: accepted.source_ids.length,
    cards: accepted.cards ?? [],
    days: accepted.days ?? [],
  };
}

export default function HomePage() {
  const habits = useHabitsToday();
  // The quick log logs through this same state while the page is mounted (a tap there changes the row,
  // the ring and the next step here at once, and cannot lead to a second event for the same habit).
  useShareHabits(habits);
  const quickLogOpen = useQuickLogOpen();
  const now = useNow();
  // The note after an AI line is hidden: shown in the page's one toast, replaced by the next log.
  const [aiNote, setAiNote] = useState<{ message: string; undo(): void } | null>(null);
  // A log made after a line was hidden replaces that note: the page has one toast, and the latest action owns it.
  useEffect(() => {
    setAiNote(null);
  }, [habits.last?.eventId]);
  const entries = useDayEntries(habits.day);
  const { state, stale } = combine(habits, entries);
  const { done, due, badge, day } = habits;
  const note = useLogNote(habits);
  // The plan and the settings come beside the day, not into its state: a page that cannot read them
  // still shows the habits, and says what is missing in the cards that need them.
  const goals = useGoals();
  const settings = useSettings();
  const focusPlans = useFocusPlans();
  const focusSessions = useFocusSessions(day);
  const storedSession = useStoredSession();
  // The person's own tick: it logs, and the first one on this device offers the install card.
  const tick = (code: string): void => {
    void habits.tick(code);
    markTicked();
  };
  const weekStart = getWeekStart();
  const lateList = useMemo(
    () => lateItems({ habits: habits.allItems, logs: habits.logs, goals: goals.data, today: day, weekStart }),
    [habits.allItems, habits.logs, goals.data, day, weekStart],
  );

  // The strength of each habit due today, from the logs this page already holds (the last 62 days, the
  // outbox over them) and the same week start as the late list, so a row and the late sentence agree. No
  // request of its own. A habit older than 62 days starts from the window, not from its first day.
  const strengths = useMemo(() => {
    const out = new Map<string, number>();
    for (const item of habits.items) {
      try {
        out.set(item.habit.code, strength(habitSpecOf(item.habit), toDomainLogs([...habits.logs], item.habit.code), day, weekStart));
      } catch {
        /* a habit the domain cannot read has no line */
      }
    }
    return out;
  }, [habits.items, habits.logs, day, weekStart]);

  let planState: 'loading' | 'ready' | 'unavailable' = 'ready';
  if (goals.data === undefined) planState = goals.state === 'loading' ? 'loading' : 'unavailable';
  // The domain cards: never hidden by a failed read (the plan may hold goals that did not arrive).
  let domainsState: 'hidden' | 'loading' | 'unavailable' | 'ready' = 'hidden';
  if (goals.data === undefined) domainsState = goals.state === 'loading' ? 'loading' : 'unavailable';
  else if (goals.data.outcomes.length > 0) domainsState = 'ready';
  let missionUnavailable: 'offline' | 'error' | undefined;
  if (settings.data === undefined && settings.query.state !== 'loading') {
    missionUnavailable = settings.query.state === 'offline' ? 'offline' : 'error';
  }

  // The badge on the app icon: build habits still to do today. The push module is loaded on demand,
  // so it stays out of the first load.
  const counted = state === 'ready' || (state === 'offline' && stale);
  useEffect(() => {
    if (!counted) return;
    void import('../../push/subscribe').then((push) => push.setBadge(badge)).catch(() => undefined);
  }, [counted, badge]);

  // The focus minutes of today with the sessions still in the outbox, against the minutes the morning
  // planned, else the daily setting. Read beside the day: a page that cannot read them shows no line.
  const planned = (entries.morning?.answers as { planned_minutes?: unknown } | undefined)?.planned_minutes;
  const focusMinutes = focusTarget(typeof planned === 'number' ? planned : null, settings.data?.focus_daily_target_min);
  const morningSaved = entries.morning !== undefined;
  const current = currentGroup(now, morningSaved);
  // On a phone in the morning the late list shows three of its items at most, then «عرض الكل».
  const phone = !useMedia(WIDE);
  const twoColumns = useMedia(TWO_COLUMNS);
  const morning = userHour(now) < EVENING_FROM_HOUR;
  const focus =
    focusSessions.query.data === undefined
      ? undefined
      : {
          minutes: minutesOn(focusSessions.sessions, day),
          target: focusMinutes,
        };

  const plan = habits.today?.plan;
  const insight = summaryInsight(
    habits.today?.insight ?? null,
    entries,
    settings.data?.ai_checkin ?? 'evening',
    settings.data?.ai_lines ?? 2,
  );

  const hero = (
    <div class="home-hero">
      <TodayHero done={done} due={due} others={habits.items.filter((i) => i.dueToday && !countsInRing(i.habit)).length} />
    </div>
  );
  const next = (
    <div class="home-next">
      <NextStep now={now} morningSaved={morningSaved} closed={entries.closed} focusMinutes={focusMinutes} />
    </div>
  );
  const install = (
    <div class="home-install">
      <InstallCard />
    </div>
  );
  const dueHabits =
    habits.items.length > 0 ? (
      <div class="home-habits">
        <DueHabits
          items={habits.items}
          current={current}
          strengths={strengths}
          onTick={tick}
          onAdd={(code, step) => void habits.add(code, step)}
          onUntick={note.untick}
          onSkip={(code) => void habits.skip(code)}
        />
      </div>
    ) : null;
  // A brand-new account has no habit: the page says what it is for and how to begin (W15). Only once
  // the day's data is read: another day's copy held offline is an empty list that proves nothing.
  const emptyStart =
    habits.loaded && habits.allItems.length === 0 ? (
      <div class="home-habits">
        <Card title="البداية" class="home-empty-start">
          <EmptyStart purpose={HOME_PURPOSE} templates={4} create={false} />
        </Card>
      </div>
    ) : null;
  const dayCards = (
    <div class="home-day">
      <DayCards
        morning={entries.morning}
        closed={entries.closed}
        showStart={!morningSaved && (!morning || entries.closed)}
        showClose={!entries.closed && morning}
      />
    </div>
  );
  const late = (
    <div class="home-late">
      <LateSection
        items={lateList}
        plan={planState}
        limit={phone && morning ? 3 : undefined}
        onTick={tick}
        onRetry={goals.reload}
      />
    </div>
  );
  const mission = (
    <div class="home-mission">
      <MissionCard
        mission={settings.data?.mission ?? ''}
        vision={settings.data?.vision ?? ''}
        loading={settings.data === undefined && settings.query.state === 'loading'}
        unavailable={missionUnavailable}
        onRetry={settings.query.reload}
      />
    </div>
  );
  const domains =
    domainsState !== 'hidden' ? (
      <section class="home-domains" aria-labelledby="home-domains-title">
        <h2 id="home-domains-title" class="home-domains-title">
          المجالات
        </h2>
        {domainsState === 'loading' && <Skeleton blockSize="120px" />}
        {domainsState === 'unavailable' && (
          <>
            <p class="late-empty">تعذّرت قراءة المجالات؛ قد تكون هناك أهداف لم تظهر.</p>
            <Button onClick={goals.reload}>إعادة المحاولة</Button>
          </>
        )}
        {domainsState === 'ready' && <DomainCards outcomes={goals.data?.outcomes ?? []} />}
      </section>
    ) : null;
  const quick = (
    <div class="home-quick">
      <QuickAccess favorites={(focusPlans.data ?? []).filter((p) => p.favorite && p.active)} session={storedSession} />
    </div>
  );
  const summary = (
    <div class="home-summary">
      <DaySummary
        morning={entries.morning}
        evening={entries.evening}
        insight={insight}
        focus={focus}
        day={day}
        numbers={{ done, due }}
        onNote={setAiNote}
      />
    </div>
  );
  // The order of the DOM is the reading order, so Tab and a screen reader follow what the eye does. Two
  // columns from 1200px: the next step and the habits under the hero, the late list and the rest beside
  // them. Under it one column: the habits come straight after the next step (what the person does
  // now), then the late list, the entries of the day, the summary and quick access, and the plan cards.
  // The install card is offered by a tick, so it sits below what the person is ticking, never between
  // the next step and the list: when it appears nothing above it moves. In the side column the quick
  // access and the summary come before the domain cards, which can be a dozen and would bury them.
  const sections = twoColumns ? (
    <div class="page-cols home-cols">
      <div class="home-main">
        {hero}
        {next}
        {dueHabits}
        {emptyStart}
        {dayCards}
        {install}
      </div>
      <div class="home-side">
        {late}
        {mission}
        {quick}
        {summary}
        {domains}
      </div>
    </div>
  ) : (
    <div class="home-flat home-cols">
      {hero}
      {next}
      {dueHabits}
      {emptyStart}
      {install}
      {late}
      {dayCards}
      {summary}
      {quick}
      {mission}
      {domains}
    </div>
  );

  return (
    <>
      <div class="home-head">
        <h1>الرئيسية</h1>
        <p class="home-date">
          <span>{fmt.day(day)}</span> <span>{fmt.hijri(day)}</span>
        </p>
        {plan?.cycle != null && plan.day_in_cycle != null && (
          <p class="home-cycle">{cycleWords(plan.cycle, plan.day_in_cycle, day, goals.data)}</p>
        )}
      </div>
      <StateFrame
        state={state}
        stale={stale}
        emptyText=""
        onRetry={() => {
          habits.reload();
          entries.reload();
        }}
        skeleton={<HomeSkeleton />}
      >
        {sections}
      </StateFrame>
      {aiNote !== null ? (
        <Toast
          message={aiNote.message}
          action={{
            label: 'تراجع',
            onAction: () => {
              aiNote.undo();
              setAiNote(null);
            },
          }}
          onDismiss={() => setAiNote(null)}
        />
      ) : (
        // While the quick log is open its own note is the one shown: the same words, once.
        <Toast
          message={quickLogOpen ? '' : note.message}
          action={quickLogOpen ? undefined : note.action}
          onDismiss={note.message && !quickLogOpen ? note.dismiss : undefined}
        />
      )}
    </>
  );
}
