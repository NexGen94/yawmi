import { useLocation } from 'preact-iso';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import type { BreathSessionOut } from '../../breath/calc';
import { useNow } from '../../breath/useClock';
import { mayAct, scopeTicket, ticketHolds } from '../../data/cache';
import { endMeditation } from '../../data/events';
import { createBell, type Stroke } from '../../meditate/bell';
import { type Feeling, meditationPayload, type MeditationEndedPayload, sessionSeconds } from '../../meditate/calc';
import { ANSWERS, bellMarks, CHECKIN, CUE, MIN_RECORDED_SECONDS, POSTURE, SAFETY_TEXT, SETTLE_SECONDS } from '../../meditate/config';
import { clearPlan, noteSaved, rememberSession, type StartPlan } from '../../meditate/local';
import { userToday } from '../../lib/calendar';
import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { HeroCard } from '../../ui/HeroCard';
import { StillLine } from './StillLine';

/** A finished session waiting for its question: it is queued when the question is answered or passed
 *  over, and with no answer if the page is left first. One event, once. */
interface Finished {
  startedMs: number;
  seconds: number;
  completed: boolean;
}

type Stage = { kind: 'settle' } | { kind: 'run'; startedMs: number } | ({ kind: 'checkin' } & Finished);

/** `m:ss` of a number of milliseconds left (rounded up: the last second shows 0:01, not 0:00). */
const clock = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${fmt.num(Math.floor(total / 60))}:${fmt.num(total % 60, { minimumIntegerDigits: 2 })}`;
};

/** The session as the week of this visit holds it until the server does: its day is the person's own. */
function localSession(id: string, payload: MeditationEndedPayload, startedMs: number): BreathSessionOut {
  return {
    id,
    day: userToday(new Date(startedMs)),
    started_at: payload.started_at ?? new Date(startedMs).toISOString(),
    ended_at: payload.ended_at ?? null,
    pattern: payload.practice,
    breaths_per_min: null,
    duration_seconds: payload.duration_seconds,
    completed: payload.completed,
    feeling: payload.feeling ?? null,
    kind: 'meditation',
  };
}

/** `/meditate/session`: the settle, the minutes, and the one question after them. Every number is computed
 *  from timestamps and the clock, so a tab that slept reads the right time when it wakes; a session never
 *  counts more than it was planned. There is no pause: «إنهاء» is always there. */
export function MeditateSession({ plan }: { plan: StartPlan }) {
  const location = useLocation();
  const now = useNow(true);
  const plannedSeconds = plan.minutes * 60;
  const plannedMs = plannedSeconds * 1000;
  const settleEnd = plan.createdMs + SETTLE_SECONDS * 1000;
  const marks = bellMarks(plan.minutes, plan.bell);

  const [stage, setStageState] = useState<Stage>({ kind: 'settle' });
  const stageRef = useRef<Stage>(stage);
  const setStage = (next: Stage): void => {
    stageRef.current = next;
    setStageState(next);
  };
  const [sound, setSound] = useState(plan.sound);
  const soundRef = useRef(plan.sound);
  const bellRef = useRef(plan.player);
  const natural = useRef(false);
  const waiting = useRef<Finished | null>(null);
  const [hard, setHard] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const place = useCallback(
    (startMs: number): void => {
      const bell = bellRef.current;
      if (bell === null || !soundRef.current) return;
      const strokes: Stroke[] = [{ atMs: startMs, count: 1 }];
      for (const t of marks) strokes.push({ atMs: startMs + t * 1000, count: 1 });
      strokes.push({ atMs: startMs + plannedMs, count: 2 });
      bell.schedule(strokes);
    },
    // the plan never changes during a session
    [],
  );

  // The bell rings at the end of the settle unless the minutes begin sooner.
  useEffect(() => {
    place(settleEnd);
  }, []);

  /** The session is queued; once it is, the person is told it was saved and it joins the week of this visit. */
  const record = useCallback(
    (finished: Finished, feeling: Feeling | null): void => {
      // The person this session is recorded for is decided here (SEC-7): a page that no longer belongs to its
      // person (this tab signed out, or it followed another tab) shows, queues and remembers nothing.
      const ticket = scopeTicket();
      if (!mayAct()) return;
      const payload = meditationPayload({
        startedMs: finished.startedMs,
        elapsedMs: finished.seconds * 1000,
        plannedSeconds,
        feeling,
      });
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      // The line and the week wait for the queue: a refused enqueue says nothing was saved, and the
      // rejection ends here (a held page is reloaded by auth/tabs.ts).
      void endMeditation(payload)
        .then((id) => {
          if (!ticketHolds(ticket)) return;
          noteSaved({ offline });
          rememberSession(localSession(id, payload, finished.startedMs));
        })
        .catch(() => undefined);
    },
    [plannedSeconds],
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
    setStage({ kind: 'run', startedMs });
  };
  const finish = (startedMs: number, elapsedMs: number): void => {
    if (stageRef.current.kind !== 'run') return;
    const seconds = sessionSeconds(elapsedMs, plannedSeconds);
    if (seconds < MIN_RECORDED_SECONDS) {
      // nothing happened in under a second: no session and no question
      bellRef.current?.cancel();
      toIdle();
      return;
    }
    const finished: Finished = { startedMs, seconds, completed: seconds >= plannedSeconds };
    if (finished.completed) natural.current = true;
    else bellRef.current?.cancel();
    waiting.current = finished;
    setStage({ kind: 'checkin', ...finished });
  };

  // The clock moves the stages: the settle runs out into the minutes, the minutes into the question.
  useEffect(() => {
    const current = stageRef.current;
    if (current.kind === 'settle' && now >= settleEnd) begin(settleEnd);
    else if (current.kind === 'run' && now - current.startedMs >= plannedMs) finish(current.startedMs, plannedMs);
  });

  const stop = (): void => {
    const current = stageRef.current;
    if (current.kind === 'settle') {
      // nothing was practised: back to the start, nothing is written
      bellRef.current?.cancel();
      toIdle();
    } else if (current.kind === 'run') finish(current.startedMs, Date.now() - current.startedMs);
  };

  const beginNow = (): void => {
    const startedMs = Date.now();
    begin(startedMs);
    place(startedMs);
  };

  const toggleSound = (): void => {
    const next = !sound;
    soundRef.current = next;
    setSound(next);
    if (!next) {
      bellRef.current?.cancel();
      return;
    }
    // inside this click: the browser allows the sound only after a gesture
    const bell = bellRef.current ?? createBell();
    bell.prime();
    bellRef.current = bell;
    const current = stageRef.current;
    if (current.kind === 'settle') place(settleEnd);
    else if (current.kind === 'run') place(current.startedMs);
  };

  const answer = (feeling: Feeling | null): void => {
    settle(feeling);
    toIdle();
  };

  // Leaving the page (a link, the back button) in the middle of a session records it as one that did not
  // complete, with the seconds that passed and no feeling: the same as «إنهاء». A closed tab cannot be
  // waited for: only a session already waiting for its question is saved then.
  useEffect(() => {
    const leave = (): void => settle(null);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      const current = stageRef.current;
      if (current.kind === 'run') {
        const elapsedMs = Date.now() - current.startedMs;
        const seconds = sessionSeconds(elapsedMs, plannedSeconds);
        if (seconds >= MIN_RECORDED_SECONDS) record({ startedMs: current.startedMs, seconds, completed: seconds >= plannedSeconds }, null);
      } else settle(null);
      // the session is over for good: the plan that opened it must not open another
      clearPlan();
      const bell = bellRef.current;
      if (bell === null) return;
      // the last strokes of a session that ran out ring on for a few seconds
      if (natural.current) setTimeout(() => bell.close(), 4000);
      else bell.close();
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
      صوت الجرس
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
            <div class="med-answers" role="group" aria-labelledby="med-question">
              {ANSWERS.map((a) => (
                <Button key={a.feeling} onClick={() => (a.feeling === 'tense' ? setHard(true) : answer(a.feeling))}>
                  {a.label}
                </Button>
              ))}
            </div>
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
