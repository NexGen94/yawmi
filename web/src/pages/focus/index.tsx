import { useLocation } from 'preact-iso';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { HourBars, hourText } from '../../charts/HourBars';
import { combine } from '../../data/combine';
import { clampCustom, type FocusPlanOut, focusTarget, hourBins, minutesOn, PRESET_MINUTES } from '../../focus/calc';
import { restoreChoice } from '../../focus/custom';
import { onPersonChange } from '../../sync/scope';
import { SESSION_WINDOW_DAYS, useFocusSessions } from '../../focus/data';
import { useGoals, useToday } from '../../goals/data';
import { useOnline } from '../../lib/use-online';
import { resolveGoal, titleOf } from '../../goals/target';
import { useHabitsToday } from '../../habits/useHabitsToday';
import { setFollowUp } from '../../focus/start';
import { fmt } from '../../lib/format';
import { holdRun } from '../../shell/session';
import { useCalendar } from '../../settings/calendar';
import { useSettings } from '../../settings/data';
import { zoneName } from '../../settings/zones';
import { Card } from '../../ui/Card';
import { Disclosure } from '../../ui/Disclosure';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { useDayEntries } from '../home/useDayEntries';
import { FocusScore } from './FocusScore';
import { PlansList, PlanTools, StoppedPlans } from './PlansList';
import { useAllFocusPlans } from './plans';
import { ScheduledBlocks } from './ScheduledBlocks';
import { SessionTimer } from './SessionTimer';
import { useFocusSession } from './useSession';
import './focus.css';

const DEFAULT_MINUTES = PRESET_MINUTES[0];

/** `?minutes=N` of a link (the morning hands its planned minutes on, V3-05): whole minutes, held to the custom
 *  range; anything else is no figure. */
function minutesParamOf(raw: string | undefined): number | undefined {
  return raw !== undefined && /^\d{1,4}$/.test(raw) ? clampCustom(Number(raw)) : undefined;
}

/** The minutes the morning journal planned for the day, when it holds a number. */
function plannedOf(answers: Record<string, unknown> | undefined): number | null {
  const planned = answers?.planned_minutes;
  return typeof planned === 'number' ? planned : null;
}

export default function FocusPage() {
  const day = useToday();
  const online = useOnline();
  const { query, path, route } = useLocation();
  const here = path.replace(/\/+$/, '');
  const onSessionPage = here === '/focus/session';
  // One reading of the plans (`?all=true`): the active ones are derived from it, not read again
  // (R-handover M-1: one request less on every load).
  const plans = useAllFocusPlans();
  const sessions = useFocusSessions(day);
  const settings = useSettings();
  const { timeZone } = useCalendar();
  const entries = useDayEntries(day);
  const habits = useHabitsToday('all');
  const goals = useGoals();
  const focus = useFocusSession(habits, sessions.refresh);
  // The page holds the session while it is open; leaving it puts the session aside on the session bar.
  useEffect(() => holdRun('focus'), []);
  // A running session has its own route (D-171 #15): the start page goes on to it, and the session's page with no
  // session (saved, discarded, ended elsewhere, or a cold visit) comes back to the start, in place both ways. Only
  // after the stored session was read, or a reload of the session's page would bounce before it. And only from the
  // start page itself: the router keeps this page drawn while the next one loads, with the new path already, and a link
  // away from a running session must be followed, not pulled back.
  const running = focus.session !== null;
  useEffect(() => {
    if (!focus.ready) return;
    if (running && here === '/focus') route('/focus/session', true);
    else if (!running && onSessionPage) route('/focus', true);
  }, [focus.ready, running, here]);

  // What the next session will be: the minutes, a plan and a goal, from the links `?plan`, `?goal` and
  // `?minutes` or from the person's choice. A plan fills all three.
  const planParam = query?.plan;
  const minutesParam = minutesParamOf(query?.minutes);
  const goalParam = query?.goal;
  const planList: FocusPlanOut[] = useMemo(() => (plans.data ?? []).filter((p) => p.active), [plans.data]);
  const [minutes, setMinutes] = useState<number>(minutesParam ?? DEFAULT_MINUTES);
  // The minutes are the person's own custom pick, remembered as such: it comes back as «مخصص», also when it is one of
  // the three. Any other choice (a preset, a typed value, a plan, a `?minutes` link) clears it.
  const [ownMinutes, setOwnMinutes] = useState(false);
  const [planId, setPlanId] = useState<string | null>(null);
  const [goalRef, setGoalRef] = useState<string | null>(goalParam ?? null);
  const appliedPlan = useRef<string | null>(null);
  // The person picked a duration or a plan: the one this device remembers must not replace it.
  const decided = useRef(planParam !== undefined || minutesParam !== undefined);

  // The last duration this device remembers for the person comes back with the page, with its kind: a preset as the
  // preset, the person's own value as «مخصص». Another person on this tab starts again from the link and reads theirs.
  useEffect(() => {
    let cancelled = false;
    const fromLink = decided.current;
    const load = (): void => {
      void restoreChoice().then((saved) => {
        if (!cancelled && saved !== undefined && !decided.current) {
          setMinutes(saved.minutes);
          setOwnMinutes(saved.kind === 'custom');
        }
      });
    };
    load();
    const stop = onPersonChange(() => {
      decided.current = fromLink;
      setMinutes(minutesParam ?? DEFAULT_MINUTES);
      setOwnMinutes(false);
      load();
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  const choose = (plan: FocusPlanOut): void => {
    decided.current = true;
    setPlanId(plan.id);
    setMinutes(plan.minutes);
    setOwnMinutes(false);
    setGoalRef(plan.goal_ref ?? goalParam ?? null);
  };
  useEffect(() => {
    if (goalParam) setGoalRef(goalParam);
  }, [goalParam]);
  useEffect(() => {
    if (!planParam || appliedPlan.current === planParam) return;
    const found = planList.find((p) => p.id === planParam);
    if (found === undefined) return;
    appliedPlan.current = planParam;
    setPlanId(found.id);
    setMinutes(found.minutes);
    setOwnMinutes(false);
    setGoalRef(found.goal_ref ?? goalParam ?? null);
  }, [planParam, goalParam, planList]);

  const plan = planList.find((p) => p.id === planId) ?? null;
  const goal = goals.data !== undefined && goalRef !== null ? resolveGoal(goals.data, goalRef) : undefined;
  const goalTitle = goal === undefined ? null : titleOf(goal);

  // A reading that is repeated after a change keeps showing what it has: only the first one is a loading state.
  const settled = <T,>(q: { state: 'loading' | 'ready' | 'error' | 'offline'; stale: boolean; data: T | undefined }) =>
    q.state === 'loading' && q.data !== undefined ? { state: 'ready' as const, stale: false } : q;
  const { state, stale } = combine(settled(plans), settled(sessions.query));
  const minutesToday = minutesOn(sessions.sessions, day);
  const target = focusTarget(
    plannedOf(entries.morning?.answers as Record<string, unknown> | undefined),
    settings.data?.focus_daily_target_min,
  );
  const bins = useMemo(() => hourBins(sessions.sessions), [sessions.sessions]);

  const habitChoices = habits.allItems
    .filter((i) => i.habit.kind === 'duration' && (i.habit.unit === 'min' || i.habit.unit === 'hour'))
    .map((i) => ({ code: i.habit.code, title: i.habit.title_ar }));
  // After a change the one list is read again; the active and the stopped ones both come from it.
  const reloadPlans = (): void => plans.reload();
  const stopped = (plans.data ?? []).filter((p) => !p.active);
  const tools = { online, habits: habitChoices, goalRef, onChanged: reloadPlans };
  const empty = plans.data !== undefined && planList.length === 0 && sessions.query.data !== undefined && sessions.sessions.length === 0;

  return (
    <div class="focus-page">
      <h1>التركيز</h1>
      <SessionTimer
        focus={focus}
        plans={planList}
        selection={{ minutes, custom: ownMinutes, plan, goalRef }}
        goalTitle={goalTitle}
        onMinutes={(n) => {
          decided.current = true;
          setMinutes(n);
          setOwnMinutes(false);
          setPlanId(null);
        }}
        onClearPlan={() => setPlanId(null)}
        onClearGoal={() => setGoalRef(null)}
      />
      {focus.ready && focus.session === null && (
        <p class="focus-breathe">
          <a
            class="focus-breathe-link"
            href="/breath"
            onClick={() => setFollowUp({ minutes, goalRef, habitCode: plan?.habit_code ?? null, planId: plan?.id ?? null })}
          >
            تنفّس أولاً
          </a>
          <span class="focus-note">اختياري تماماً، ثم يبدأ التركيز بعد التنفّس</span>
        </p>
      )}
      {/* the session's page is the session alone: the plans and the numbers wait on the start page */}
      {!onSessionPage && (
        <StateFrame
          state={state}
          stale={stale}
          empty={false}
          emptyText="لا خطط ولا جلسات بعد"
          onRetry={() => {
            plans.reload();
            sessions.query.reload();
          }}
          skeleton={
            <div class="focus-col">
              <Skeleton blockSize="180px" />
              <Skeleton blockSize="180px" />
            </div>
          }
        >
          <div class="page-cols">
            <div class="focus-col">
              {/* The zero start keeps the two columns (V3-09): what is missing and the templates here, the score
                  ring and the hours at zero beside them, so the page reads the same before the first session. */}
              {empty ? (
                <>
                  <p class="focus-empty">لا خطط ولا جلسات بعد</p>
                  <PlanTools {...tools} />
                </>
              ) : (
                <>
                  <PlansList {...tools} plans={planList} chosenId={planId} onChoose={choose} />
                  <ScheduledBlocks plans={planList} />
                </>
              )}
              <StoppedPlans plans={stopped} online={online} onChanged={reloadPlans} />
            </div>
            <div class="focus-col">
              <FocusScore minutes={minutesToday} target={target} />
              <Card title="توزيع الساعات" class="focus-hours">
                <HourBars bins={bins} />
                <p class="focus-note">{`آخر ${fmt.count(SESSION_WINDOW_DAYS, 'day')}، ${zoneName(timeZone)}`}</p>
                <Disclosure summary="جدول الساعات">
                  <HoursTable bins={bins} />
                </Disclosure>
              </Card>
            </div>
          </div>
        </StateFrame>
      )}
    </div>
  );
}

function HoursTable({ bins }: { bins: number[] }) {
  const rows = bins.map((m, hour) => ({ hour, m })).filter((r) => r.m > 0);
  if (rows.length === 0) return <p class="focus-note">لا بيانات بعد</p>;
  return (
    <ul class="focus-hours-list">
      {rows.map((r) => (
        <li key={r.hour}>{`${hourText(r.hour)} · ${fmt.count(Math.round(r.m), 'minute')}`}</li>
      ))}
    </ul>
  );
}
