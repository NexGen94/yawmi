import { useLocation } from 'preact-iso';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import { useNow } from '../../breath/useClock';
import { scopeTicket, ticketHolds } from '../../data/cache';
import { createBell } from '../../meditate/bell';
import { type Feeling, sessionSeconds } from '../../meditate/calc';
import { ANSWERS, bellMarks, CHECKIN, CUE, MIN_RECORDED_SECONDS, POSTURE, SAFETY_TEXT, SETTLE_SECONDS } from '../../meditate/config';
import { clearPlan, type StartPlan } from '../../meditate/local';
import { beginMeditationRun, closeBell, type Finished, placeBell, recordMeditation } from '../../meditate/run';
import { fmt } from '../../lib/format';
import { PausedLine } from '../../shell/PausedLine';
import { endRun, holdRun, liveRun, useRun } from '../../shell/session';
import { Button } from '../../ui/Button';
import { HeroCard } from '../../ui/HeroCard';
import { StillLine } from './StillLine';

type Stage = { kind: 'settle' } | { kind: 'run'; startedMs: number } | ({ kind: 'checkin' } & Finished);

/** `m:ss` of a number of milliseconds left (rounded up: the last second shows 0:01, not 0:00). */
const clock = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${fmt.num(Math.floor(total / 60))}:${fmt.num(total % 60, { minimumIntegerDigits: 2 })}`;
};

/** `/meditate/session`: the settle, the minutes, and the one question after them. Every number is computed
 *  from timestamps and the clock, so a tab that slept reads the right time when it wakes; a session never
 *  counts more than it was planned. «إنهاء» is always there. Leaving the page in the minutes puts the session aside
 *  on the session bar (meditate/run.ts): it is found running when the page is opened again, and the shell records
 *  it at its planned time if nobody is looking. The bar can pause it. */
export function MeditateSession({ plan }: { plan: StartPlan }) {
  const location = useLocation();
  const live = useRun('meditate');
  const pausedMs = live?.pausedAt != null ? Date.parse(live.pausedAt) : null;
  const ticking = useNow(pausedMs === null);
  // paused, the clock reads the moment it stood
  const now = pausedMs === null ? ticking : Math.min(ticking, pausedMs);
  const plannedSeconds = plan.minutes * 60;
  const plannedMs = plannedSeconds * 1000;
  const settleEnd = plan.createdMs + SETTLE_SECONDS * 1000;
  const marks = bellMarks(plan.minutes, plan.bell);

  // Opened again after the session was put aside, the minutes are already running: the page finds its place by them.
  const [stage, setStageState] = useState<Stage>(() => (plan.beganMs === undefined ? { kind: 'settle' } : { kind: 'run', startedMs: plan.beganMs }));
  const stageRef = useRef<Stage>(stage);
  const setStage = (next: Stage): void => {
    stageRef.current = next;
    setStageState(next);
  };
  const [sound, setSound] = useState(plan.sound);
  const bellRef = useRef(plan.player);
  const natural = useRef(false);
  const waiting = useRef<Finished | null>(null);
  // The person this page was opened for (SEC-7): its run begins, ends and is recorded for that person or for nobody.
  // A change of person in this tab does not hold the page and does not unmount it (the shell drops the run, the page
  // stays), so without this the minutes would begin or be recorded under the next person with this plan.
  const [ticket] = useState(scopeTicket);
  const [hard, setHard] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const place = (startMs: number): void => placeBell(plan, startMs);

  // The bell rings at the end of the settle unless the minutes begin sooner.
  useEffect(() => {
    if (plan.beganMs === undefined) place(settleEnd);
  }, []);

  // The page holds the run while it is open; leaving it puts the run aside on the session bar.
  useEffect(() => holdRun('meditate'), []);

  const record = useCallback(
    (finished: Finished, feeling: Feeling | null): void => recordMeditation(plan, finished, feeling, ticket),
    [plan, ticket],
  );
  const settle = useCallback(
    (feeling: Feeling | null): void => {
      const finished = waiting.current;
      if (finished === null) return;
      waiting.current = null;
      record(finished, feeling);
    },
    [record],
  );

  const toIdle = (): void => location.route('/meditate', true);

  const begin = (startedMs: number): void => {
    if (stageRef.current.kind !== 'settle') return;
    // another person is in force: no run begins for them with this plan, and nothing is written
    if (!ticketHolds(ticket)) {
      bellRef.current?.cancel();
      toIdle();
      return;
    }
    // another session running holds the bell and the bar: this one does not begin (the start page does not offer it)
    if (!beginMeditationRun(plan, startedMs)) {
      bellRef.current?.cancel();
      toIdle();
      return;
    }
    setStage({ kind: 'run', startedMs });
  };
  const finish = (startedMs: number, elapsedMs: number): void => {
    if (stageRef.current.kind !== 'run') return;
    // another person is in force: the shell already let go of this run; nothing is recorded, for anyone
    if (!ticketHolds(ticket)) {
      bellRef.current?.cancel();
      toIdle();
      return;
    }
    endRun({ kind: 'meditate' });
    const seconds = sessionSeconds(elapsedMs, plannedSeconds);
    if (seconds < MIN_RECORDED_SECONDS) {
      // nothing happened in under a second: no session and no question
      bellRef.current?.cancel();
      toIdle();
      return;
    }
    // the real start is told, not the clock moved on by the pauses: the session stays on the day it began (D-175)
    const first = plan.firstMs ?? startedMs;
    const finished: Finished = { startedMs: first, stoodMs: startedMs - first, seconds, completed: seconds >= plannedSeconds };
    if (finished.completed) natural.current = true;
    else bellRef.current?.cancel();
    waiting.current = finished;
    setStage({ kind: 'checkin', ...finished });
  };

  // The clock moves the stages: the settle runs out into the minutes, the minutes into the question.
  useEffect(() => {
    const current = stageRef.current;
    if (current.kind === 'settle' && now >= settleEnd) begin(settleEnd);
    else if (current.kind === 'run' && pausedMs === null && now - runStart(current) >= plannedMs) finish(runStart(current), plannedMs);
  });

  /** Where the minutes began now: moved on by a pause that was resumed. */
  const runStart = (current: { startedMs: number }): number => (live !== null ? Date.parse(live.startedAt) : current.startedMs);

  const stop = (): void => {
    const current = stageRef.current;
    if (current.kind === 'settle') {
      // nothing was practised: back to the start, nothing is written
      bellRef.current?.cancel();
      toIdle();
    } else if (current.kind === 'run') finish(runStart(current), (pausedMs ?? Date.now()) - runStart(current));
  };

  const beginNow = (): void => {
    const startedMs = Date.now();
    begin(startedMs);
    if (stageRef.current.kind === 'run') place(startedMs);
  };

  const toggleSound = (): void => {
    const next = !sound;
    plan.sound = next;
    setSound(next);
    if (!next) {
      bellRef.current?.cancel();
      return;
    }
    // inside this click: the browser allows the sound only after a gesture
    const bell = bellRef.current ?? createBell();
    bell.prime();
    bellRef.current = bell;
    plan.player = bell;
    const current = stageRef.current;
    if (current.kind === 'settle') place(settleEnd);
    else if (current.kind === 'run') place(runStart(current));
  };

  const answer = (feeling: Feeling | null): void => {
    settle(feeling);
    toIdle();
  };

  // Leaving the page (a link, the back button) in the middle of the minutes puts the session aside on the bar: nothing is
  // recorded and the bell goes on. Leaving the settle (nothing was practised) or the question (the session is waiting
  // for it) ends here: a session waiting for its question is saved with no answer. A closed tab cannot be waited
  // for: only a session already waiting for its question is saved then.
  useEffect(() => {
    const leave = (): void => settle(null);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      const current = stageRef.current;
      if (current.kind === 'run' && liveRun()?.kind === 'meditate') return;
      settle(null);
      // the session is over for good: the plan that opened it must not open another
      clearPlan();
      const bell = bellRef.current;
      if (bell === null) return;
      closeBell(plan, natural.current);
    };
  }, [settle, record, plannedSeconds]);

  // The focus follows the stage: the heading of the settle, of the minutes, of the question.
  const previous = useRef<Stage['kind'] | null>(null);
  useEffect(() => {
    if (previous.current === stage.kind) return;
    previous.current = stage.kind;
    headingRef.current?.focus();
  }, [stage.kind]);

  const soundButton = (
    <button type="button" class="btn btn-quiet med-sound" aria-pressed={sound ? 'true' : 'false'} onClick={toggleSound}>
      <span>صوت الجرس</span>
      <span class="med-sound-state" aria-hidden="true">
        {sound ? 'يعمل' : 'مكتوم'}
      </span>
    </button>
  );
  const fractions = marks.map((t) => t / plannedSeconds);

  if (stage.kind === 'settle') {
    const left = Math.max(1, Math.ceil((settleEnd - now) / 1000));
    return (
      <div class="med-session" data-stage="settle">
        <HeroCard class="med-hero">
          <h2 class="card-title" tabIndex={-1} ref={headingRef}>
            التهيئة
          </h2>
          <p class="med-clock num" aria-hidden="true">
            {fmt.num(left)}
          </p>
          <p class="med-sub">{`تبدأ الجلسة بعد ${fmt.count(left, 'second')}`}</p>
          <p class="med-posture">{POSTURE}</p>
          <StillLine p={0} marks={fractions} label={`الجلسة لم تبدأ بعد: ${fmt.stat(plan.minutes, 'minute')}`} />
          <div class="med-actions">
            <button type="button" class="btn btn-primary" onClick={beginNow}>
              بدء الآن
            </button>
            <Button onClick={stop}>إنهاء</Button>
            {soundButton}
          </div>
        </HeroCard>
      </div>
    );
  }

  if (stage.kind === 'run') {
    const elapsedMs = Math.max(0, Math.min(plannedMs, now - stage.startedMs));
    const leftMs = plannedMs - elapsedMs;
    const share = elapsedMs / plannedMs;
    return (
      <div class="med-session" data-stage="run">
        <HeroCard class="med-hero">
          <h2 class="card-title" tabIndex={-1} ref={headingRef}>
            جلسة تأمل
          </h2>
          <p class="med-clock num" role="timer" aria-label={`المتبقي ${clock(leftMs)}`}>
            {clock(leftMs)}
          </p>
          <p class="med-sub">
            {'مضى '}
            <span class="num">{clock(elapsedMs)}</span>
          </p>
          <StillLine p={share} marks={fractions} label={`مضى ${fmt.pct(share)} من الجلسة`} />
          {pausedMs !== null && <PausedLine />}
          <p class="med-cue">{CUE}</p>
          <div class="med-actions">
            <Button onClick={stop}>إنهاء</Button>
            {soundButton}
          </div>
        </HeroCard>
      </div>
    );
  }

  const full = stage.completed;
  return (
    <div class="med-session" data-stage="checkin">
      <HeroCard class="med-hero">
        <h2 class="card-title" tabIndex={-1} ref={headingRef}>
          بعد الجلسة
        </h2>
        {full ? (
          <p class="med-sub">{`انتهت الجلسة: ${fmt.stat(plan.minutes, 'minute')} كاملة`}</p>
        ) : (
          <>
            <p class="med-sub">{`${clock(stage.seconds * 1000)} من ${fmt.stat(plan.minutes, 'minute')}`}</p>
            <p class="med-sub">لم تكتمل هذه الجلسة</p>
          </>
        )}
        <p class="med-cue">{CHECKIN.intro}</p>
        <h3 class="med-question" id="med-question">
          {CHECKIN.question}
        </h3>
        {hard ? (
          <div class="med-hard">
            <p class="med-hard-answer">{ANSWERS[2].label}</p>
            <p class="med-hard-line" role="note">
              {CHECKIN.hard}
            </p>
            <div class="med-actions">
              <button type="button" class="btn btn-primary" onClick={() => answer('tense')}>
                حفظ الجلسة
              </button>
              <Button onClick={() => setHard(false)}>تغيير الجواب</Button>
            </div>
          </div>
        ) : (
          <>
            <fieldset class="med-answers" aria-labelledby="med-question">
              {ANSWERS.map((a) => (
                <Button key={a.feeling} onClick={() => (a.feeling === 'tense' ? setHard(true) : answer(a.feeling))}>
                  {a.label}
                </Button>
              ))}
            </fieldset>
            <p class="med-note">{CHECKIN.note}</p>
            <div class="med-actions">
              <Button onClick={() => answer(null)}>{CHECKIN.skip}</Button>
            </div>
          </>
        )}
        {typeof navigator !== 'undefined' && navigator.onLine === false && <p class="med-note">{CHECKIN.offline}</p>}
        <p class="med-safety">{SAFETY_TEXT}</p>
      </HeroCard>
    </div>
  );
}
