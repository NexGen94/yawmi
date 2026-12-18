/// <reference types="vite/client" />
// (for the stylesheet import below: the test tsconfig does not load vite client types itself)

import { useLocation } from 'preact-iso';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { getWeekStart } from '../../lib/calendar';
import type { BreathSessionOut } from '../../breath/calc';
import { mergeSessions, useBreathSessions } from '../../breath/data';
import { PATTERNS, type PatternCode } from '../../breath/patterns';
import { clearBreathRun, handOverToFocus, peekBreathRun, startBreathRun, useBreathRun } from '../../breath/run';
import { type Choice, choiceFromPrefs, defaultChoice, prefsOf, sameChoice } from '../../breath/prefs';
import { type Cue, createCue } from '../../breath/sound';
import { type BreathEndedPayload, breathPayload, type Feeling } from '../../breath/timing';
import { mayAct, type ScopeTicket, scopeTicket, ticketHolds } from '../../data/cache';
import { endBreath } from '../../data/events';
import { clearFollowUp, takeFollowUp, useFollowUp } from '../../focus/start';
import { useToday } from '../../goals/data';
import { useOnline } from '../../lib/use-online';
import { navigate } from '../../lib/navigate';
import { userToday } from '../../lib/today';
import { fmt } from '../../lib/format';
import { useSettings } from '../../settings/data';
import { useDigits } from '../../settings/digits';
import { holdRun, useRun } from '../../shell/session';
import { OTHER_RUNNING, useOtherRunning } from '../../shell/other-running';
import { onPersonChange } from '../../sync/scope';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { HeroCard } from '../../ui/HeroCard';
import { StateFrame } from '../../ui/StateFrame';
import { Skeleton } from '../../ui/Skeleton';
import { HoldTest } from './HoldTest';
import { PatternPicker, StyleGrid } from './PatternPicker';
import { SessionCheckin } from './SessionCheckin';
import { SessionRun, SessionSheet } from './SessionSheet';
import { WeekRing } from './WeekRing';
import './breath.css';

interface CheckinStage {
  kind: 'checkin';
  pattern: PatternCode;
  rate: number;
  /** The real start (the day of the session), not the clock moved on by the pauses. */
  startedMs: number;
  /** The time it stood in pauses. */
  stoodMs: number;
  elapsedMs: number;
  plannedSeconds: number;
}

type Stage =
  | { kind: 'idle' }
  | { kind: 'running'; startedMs: number; pattern: PatternCode; rate: number; minutes: number; cue: Cue | null }
  | CheckinStage;

function localSession(id: string, payload: BreathEndedPayload, startedMs: number): BreathSessionOut {
  return {
    id,
    day: userToday(new Date(startedMs)),
    started_at: payload.started_at ?? new Date(startedMs).toISOString(),
    ended_at: payload.ended_at ?? null,
    pattern: payload.pattern,
    breaths_per_min: payload.breaths_per_min ?? null,
    duration_seconds: payload.duration_seconds ?? null,
    completed: payload.completed,
    feeling: payload.feeling ?? null,
    kind: 'breath',
  };
}

/** `/breath`: the paced sessions, the weekly ring and the optional hold test. The
 *  safety text is on the page in every state. A session needs no connection: it is timed here and
 *  queued like every record. Only the data of the week (the ring, the means) waits for the server. */
export default function BreathPage() {
  useDigits();
  const today = useToday();
  const online = useOnline();
  const settings = useSettings();
  const sessionsQuery = useBreathSessions(today);
  const [local, setLocal] = useState<BreathSessionOut[]>([]);
  const [choice, setChoice] = useState<Choice>(() => defaultChoice(Date.now()));
  const touched = useRef(false);
  // A session that runs is the shell's (breath/run.ts): leaving the page puts it aside, coming back finds it. This
  // page keeps only the question after it.
  const run = useBreathRun();
  const paused = useRun('breath')?.pausedAt ?? null;
  const elsewhere = useOtherRunning('breath', '/breath');
  const followUp = useFollowUp();
  const [checkin, setCheckin] = useState<CheckinStage | null>(null);
  const stage: Stage = checkin ?? (run === null ? { kind: 'idle' } : { kind: 'running', ...run });
  // The running breath and the question after it have their own route (D-171 #15), as the meditation has: the start
  // page goes on to it, and the session's page with nothing running (the end, a cold visit, a reload: the run lives in
  // this tab's memory) comes back to the start, in place both ways. One component, so the question survives the move.
  const { path, route } = useLocation();
  const here = path.replace(/\/+$/, '');
  const onSessionPage = here === '/breath/session';
  const inSession = stage.kind !== 'idle';
  // Only from the start page itself: the router keeps this page drawn while the next one loads, with the new path
  // already, and a link away from a running breath must be followed, not pulled back.
  useEffect(() => {
    if (inSession && here === '/breath') route('/breath/session', true);
    else if (!inSession && onSessionPage) route('/breath', true);
  }, [inSession, here]);
  const [active, setActive] = useState<'hold' | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const startRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const mounted = useRef(true);

  const sessions = useMemo(() => mergeSessions(sessionsQuery.data ?? [], local), [sessionsQuery.data, local]);

  // The saved choices come back in the next session, unless the person has already chosen here.
  const saved = settings.data;
  useEffect(() => {
    if (saved !== undefined && !touched.current) setChoice(choiceFromPrefs(saved.breath_prefs, defaultChoice(Date.now())));
  }, [saved]);

  const change = (patch: Partial<Choice>): void => {
    touched.current = true;
    setChoice((c) => ({ ...c, ...patch }));
  };
  const pickPattern = (pattern: PatternCode): void => change({ pattern, rate: PATTERNS[pattern].rate });

  /** The session is on the screen at once, and also in the list of the week until the server holds it. */
  const remember = useCallback((id: string, payload: BreathEndedPayload, startedMs: number, ticket: ScopeTicket): void => {
    // queued for A, then B signed in over this tab: A's breath does not join B's week
    if (mounted.current && ticketHolds(ticket)) setLocal((list) => [...list, localSession(id, payload, startedMs)]);
  }, []);
  // Nothing of one person's week stays for the next: a pairing or a switch in this tab does not reload the page (a page
  // held by another tab's change is reloaded, and keeps what it shows until then).
  useEffect(
    () =>
      onPersonChange(() => {
        if (mayAct()) setLocal([]);
      }),
    [],
  );

  // The person a test or a session is recorded for is the one in force when it began or ended (SEC-7): a change of
  // person in this tab does not hold the page, so a test stopped or a question answered after it would queue A's
  // breath in B's outbox. Each recording checks the ticket taken then.
  const testTicket = useRef<ScopeTicket | null>(null);
  const queueTest = (payload: BreathEndedPayload): void => {
    const ticket = testTicket.current ?? scopeTicket();
    testTicket.current = null;
    if (!ticketHolds(ticket) || !mayAct()) return;
    const startedMs = Date.parse(payload.started_at ?? '') || Date.now();
    void endBreath(payload)
      .then((id) => remember(id, payload, startedMs, ticket))
      .catch(() => undefined);
  };

  // The session waiting for its question: it is queued when the question is answered or passed over,
  // and, if the page is left first, with no answer. One event, once.
  const waiting = useRef<CheckinStage | null>(null);
  const waitingTicket = useRef<ScopeTicket | null>(null);
  // the start of the focus that followed this breath, while the question after it is open
  const focusStart = useRef<Promise<boolean> | null>(null);
  const record = useCallback(
    (session: CheckinStage, feeling: Feeling | null, ticket: ScopeTicket): void => {
      if (!ticketHolds(ticket) || !mayAct()) return;
      const payload = breathPayload({ ...session, feeling });
      void endBreath(payload)
        .then((id) => remember(id, payload, session.startedMs, ticket))
        .catch(() => undefined);
    },
    [remember],
  );
  const settle = useCallback(
    (feeling: Feeling | null): void => {
      const session = waiting.current;
      if (session === null) return;
      const ticket = waitingTicket.current ?? scopeTicket();
      waiting.current = null;
      waitingTicket.current = null;
      record(session, feeling, ticket);
    },
    [record],
  );
  useEffect(() => {
    const leave = (): void => settle(null);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      mounted.current = false;
      settle(null);
    };
  }, [settle]);

  // The page holds the run while it is open; leaving it puts the run aside on the session bar, and the shell ends it at
  // its planned time if nobody is looking. A choice of «تنفّس أولاً» that no session was started for goes with the page.
  useEffect(() => {
    const release = holdRun('breath');
    return () => {
      release();
      if (peekBreathRun() === null) clearFollowUp();
    };
  }, []);

  const saveChoice = (): void => {
    if (!touched.current || !online) return;
    const stored = settings.data?.breath_prefs;
    if (stored && sameChoice(choiceFromPrefs(stored, choice), choice)) return;
    void settings.save({ breath_prefs: prefsOf(choice) }).then((ok) => mounted.current && setSaveFailed(!ok));
  };

  const start = (): void => {
    // The sound is made inside this click: the browser allows it only after a gesture.
    let cue: Cue | null = null;
    if (choice.sound) {
      cue = createCue();
      cue.prime();
    }
    if (startBreathRun({ pattern: choice.pattern, rate: choice.rate, minutes: choice.minutes, cue }) === null) {
      cue?.close();
      return;
    }
    saveChoice();
  };

  const endRun = (elapsedMs: number): void => {
    const current = peekBreathRun();
    if (current === null) return;
    // Nothing happened in under a second: no session and no question.
    if (elapsedMs < 1000) {
      clearBreathRun();
      clearFollowUp();
      return;
    }
    const session: CheckinStage = {
      kind: 'checkin',
      pattern: current.pattern,
      rate: current.rate,
      startedMs: current.beganMs,
      stoodMs: current.startedMs - current.beganMs,
      elapsedMs,
      plannedSeconds: current.minutes * 60,
    };
    // The person it is for (the answer to the question, and the focus that was waiting) is decided here, with the
    // run's end, before any await.
    const ticket = scopeTicket();
    waiting.current = session;
    waitingTicket.current = ticket;
    setCheckin(session);
    // the focus that was waiting for this breath begins now, with the breath: the question after it may be answered or left.
    const after = takeFollowUp();
    clearBreathRun({ keepAside: after !== null });
    if (after !== null) focusStart.current = handOverToFocus(after, ticket);
  };

  const answer = (feeling: Feeling | null): void => {
    settle(feeling);
    setCheckin(null);
    // the focus began with the breath; the person who answers is taken to it
    const started = focusStart.current;
    focusStart.current = null;
    void started?.then((ok) => {
      if (ok && mounted.current) navigate('/focus/session');
    });
  };

  // The focus follows the stage: the heading of the session, then of the question, then the start.
  const previous = useRef<Stage['kind']>('idle');
  useEffect(() => {
    const before = previous.current;
    previous.current = stage.kind;
    if (before === stage.kind) return;
    if (stage.kind === 'idle') startRef.current?.focus();
    else headingRef.current?.focus();
  }, [stage.kind]);

  const target = settings.data?.breath_weekly_target_min ?? null;
  const busy = stage.kind !== 'idle' || active !== null || elsewhere;
  const testProps = {
    sessions,
    disabled: stage.kind !== 'idle',
    onActive: (on: boolean) => {
      if (on) testTicket.current = scopeTicket();
      setActive(on ? 'hold' : null);
    },
    onDone: queueTest,
  };

  return (
    <div class="breath-page">
      <h1>التنفّس</h1>
      {/* the session's page is the session alone: the week and the tests wait on the start page */}
      <div class={onSessionPage ? 'breath-session-cols' : 'page-cols'}>
        <div class="breath-main">
          <HeroCard class="breath-hero">
            <div class="breath-stage" data-stage={stage.kind}>
              {stage.kind === 'idle' && (
                <>
                  <h2 class="card-title" tabIndex={-1} ref={headingRef}>
                    جلسة تنفّس
                  </h2>
                  {followUp !== null && (
                    <p class="breath-follow" role="status">
                      <span>{`بعد هذه الجلسة يبدأ التركيز: ${fmt.count(followUp.minutes, 'minute')}`}</span>
                      <Button onClick={clearFollowUp}>بلا تركيز بعدها</Button>
                    </p>
                  )}
                  <PatternPicker pattern={choice.pattern} rate={choice.rate} />
                  <SessionSheet
                    choice={choice}
                    pattern={choice.pattern}
                    onChange={change}
                    disabled={busy}
                    online={online}
                    saveFailed={saveFailed}
                    onStart={start}
                    startRef={startRef}
                  />
                  {elsewhere && <p class="breath-hint">{OTHER_RUNNING}</p>}
                </>
              )}
              {stage.kind === 'running' && (
                <>
                  <h2 class="card-title" tabIndex={-1} ref={headingRef}>
                    {`جلسة جارية · ${PATTERNS[stage.pattern].label}`}
                  </h2>
                  <SessionRun
                    pattern={stage.pattern}
                    rate={stage.rate}
                    minutes={stage.minutes}
                    startedMs={stage.startedMs}
                    pausedAt={paused}
                    onEnd={endRun}
                  />
                </>
              )}
              {stage.kind === 'checkin' && (
                <>
                  <h2 class="card-title" tabIndex={-1} ref={headingRef}>
                    بعد الجلسة
                  </h2>
                  <SessionCheckin onChoose={answer} />
                </>
              )}
            </div>
          </HeroCard>
        </div>
        {!onSessionPage && (
          <div class="breath-side">
            <Card title="هذا الأسبوع" class="breath-card">
              <StateFrame
                state={sessionsQuery.state}
                stale={sessionsQuery.stale}
                // empty is the week itself: its seven days at zero, and what a first session takes (plan 3.10)
                empty={false}
                emptyText="لا جلسات بعد."
                onRetry={sessionsQuery.reload}
                skeleton={
                  <div class="week-skeleton">
                    <Skeleton round blockSize="112px" inlineSize="112px" />
                    <Skeleton inlineSize="60%" />
                  </div>
                }
              >
                <WeekRing sessions={sessions} today={today} weekStart={getWeekStart()} target={target} />
              </StateFrame>
            </Card>
            <HoldTest {...testProps} />
          </div>
        )}
      </div>
      {/* the styles to compare, full width at the foot of the start page (plan 3.10); not while a session runs */}
      {!onSessionPage && stage.kind === 'idle' && <StyleGrid pattern={choice.pattern} onChange={pickPattern} />}
    </div>
  );
}
