import { useLocation } from 'preact-iso';
import { useId, useMemo, useRef, useState } from 'preact/hooks';

import { mergeSessions } from '../../breath/data';
import { scopeTicket } from '../../data/cache';
import { getWeekStart } from '../../lib/calendar';
import { createBell } from '../../meditate/bell';
import { weekDays, weekMinutes, weekSessions } from '../../meditate/calc';
import { BELLS, type BellChoice, bellMarks, DURATIONS, MAX_MINUTES, MIN_MINUTES, SAFETY_TEXT } from '../../meditate/config';
import { useMeditationSessions } from '../../meditate/data';
import { type Choice, getChoice, handOver, setChoice, useMeditateStore } from '../../meditate/local';
import { useToday } from '../../goals/data';
import { useOnline } from '../../lib/use-online';
import { fmt } from '../../lib/format';
import { useRun } from '../../shell/session';
import { OTHER_RUNNING, useOtherRunning } from '../../shell/other-running';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Disclosure } from '../../ui/Disclosure';
import { Field } from '../../ui/Field';
import { HeroCard } from '../../ui/HeroCard';
import { Segmented } from '../../ui/Segmented';
import { Skeleton } from '../../ui/Skeleton';
import { StateFrame } from '../../ui/StateFrame';
import { Switch } from '../../ui/Switch';
import { StillLine } from './StillLine';
import type { TargetedKeyboardEvent } from 'preact';

const GUIDE_STEPS = [
  'جلسة مريحة، والظهر معتدل، والعينان مغمضتان أو تنظران إلى الأسفل.',
  'ملاحظة النفَس عند الأنف أو البطن، دون تغييره.',
  'إذا شرد الانتباه، يُلاحَظ ذلك بلطف ويعود إلى النفَس.',
  'عند الجرس الأخير، لحظة هدوء قبل النهوض.',
] as const;

/** «كيف أتأمل؟» (plan 3.11): four short steps for a beginner, in a disclosure that Escape closes, the focus going back
 *  to its summary. */
function Guide() {
  // on the summary, the one control of the disclosure and where the focus is while it is open
  const onKeyDown = (event: TargetedKeyboardEvent<HTMLElement>): void => {
    const summary = event.currentTarget;
    const details = summary.closest('details');
    if (event.key !== 'Escape' || details === null || !details.open) return;
    event.preventDefault();
    event.stopPropagation();
    details.open = false;
    summary.focus();
  };
  return (
    <details class="disclosure med-guide">
      <summary class="disclosure-summary" onKeyDown={onKeyDown}>
        <span>كيف أتأمل؟</span>
      </summary>
      <ol class="disclosure-body med-guide-steps">
        {GUIDE_STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </details>
  );
}

const RECENT = 4;

/** «آخر الجلسات» (plan 3.11): the latest four sessions, newest first, each with its day and its minutes. */
function RecentSessions({ sessions, loading }: { sessions: readonly { id: string; day: string; started_at: string; duration_seconds: number | null }[]; loading: boolean }) {
  const latest = [...sessions].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, RECENT);
  return (
    <Card title="آخر الجلسات" class="med-recent">
      {loading ? (
        <Skeleton inlineSize="70%" />
      ) : latest.length === 0 ? (
        <p class="med-not-treatment">لا جلسات مسجّلة.</p>
      ) : (
        <ul class="med-recent-list">
          {latest.map((s) => (
            <li key={s.id}>
              <span>{fmt.dayShort(s.day)}</span>
              <span class="num">{fmt.count(Math.round((s.duration_seconds ?? 0) / 60), 'minute')}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** «مدة أخرى»: whole minutes from `MIN_MINUTES` to `MAX_MINUTES`, typed in any digits; empty means none chosen. */
function parseCustom(raw: string): { minutes: number | null; invalid: boolean } {
  const text = fmt.latin(raw).trim();
  if (text === '') return { minutes: null, invalid: false };
  const n = Number(text);
  const ok = /^\d+$/.test(text) && Number.isInteger(n) && n >= MIN_MINUTES && n <= MAX_MINUTES;
  return ok ? { minutes: n, invalid: false } : { minutes: null, invalid: true };
}

/** The figure and its unit apart, from the one place that knows the noun: «10 دقائق» is «10» and «دقائق». */
function figure(minutes: number): { number: string; unit: string } {
  const text = fmt.stat(minutes, 'minute');
  const at = text.indexOf(' ');
  return { number: text.slice(0, at), unit: text.slice(at + 1) };
}

/** `/meditate`: the length, the bell and the sound before a session, and the minutes of the week. The
 *  safety line is on the page in every state. A session needs no connection: it is timed on the device and
 *  queued like every record; only the week waits for the server. */
export function MeditateIdle() {
  const today = useToday();
  const online = useOnline();
  const location = useLocation();
  const query = useMeditationSessions(today);
  const store = useMeditateStore();
  const [choice, setChoiceState] = useState<Choice>(getChoice);
  const [custom, setCustom] = useState('');
  const startRef = useRef<HTMLButtonElement | null>(null);
  // a breath or a focus that runs: two sessions never run at once, and the one that runs is on the bar
  const elsewhere = useOtherRunning('meditate', '/meditate');
  // a meditation of this very page, put aside on the bar: «بدء التأمل» would start over what runs
  const running = useRun('meditate') !== null;

  // Built on every render: the digits setting can arrive after the page's chunk (a cold deep link) or change later.
  const durationOptions = DURATIONS.map((m) => ({ value: String(m), label: fmt.num(m) }));
  const typed = parseCustom(custom);
  const sessions = useMemo(() => mergeSessions(query.data ?? [], [...store.sessions]), [query.data, store.sessions]);
  const weekStart = getWeekStart();
  const minutesOfWeek = weekMinutes(sessions, today, weekStart);
  const sessionsOfWeek = weekSessions(sessions, today, weekStart).length;

  const change = (patch: Partial<Choice>): void => {
    const next = { ...choice, ...patch };
    // «كل 5 دقائق» makes no sense in five minutes or less: it falls back to none
    if (next.bell === 'every5' && next.minutes <= 5) next.bell = 'none';
    setChoice(next);
    setChoiceState(next);
  };
  const pickChip = (value: string): void => {
    setCustom('');
    change({ minutes: Number(value) });
  };
  const typeCustom = (raw: string): void => {
    setCustom(raw);
    const { minutes } = parseCustom(raw);
    if (minutes !== null) change({ minutes });
  };

  const start = (): void => {
    if (typed.invalid || elsewhere || running) return;
    // The sound player is made inside this click: the browser allows a sound only after a gesture.
    let player = null;
    if (choice.sound) {
      player = createBell();
      player.prime();
    }
    // the person of the session is decided in this click, not while the session page is drawn
    handOver({ ...choice, createdMs: Date.now(), player, ticket: scopeTicket() });
    location.route('/meditate/session');
  };

  const marks = bellMarks(choice.minutes, choice.bell).map((t) => t / (choice.minutes * 60));
  const shown = figure(choice.minutes);
  const weekFigure = figure(minutesOfWeek);
  const isChip = (DURATIONS as readonly number[]).includes(choice.minutes) && custom === '';
  const every5Reason = useId();
  const every5Off = choice.minutes <= 5;
  const bellOptions = BELLS.map((b) => {
    const off = b.value === 'every5' && every5Off;
    return { ...b, disabled: off, describedBy: off ? every5Reason : undefined };
  });
  const rangeText = `المدة من ${fmt.num(MIN_MINUTES)} إلى ${fmt.num(MAX_MINUTES)} دقيقة`;

  return (
    <div class="med-page">
      <h1>التأمل</h1>
      <div class="page-cols">
        <div class="med-main">
          <HeroCard class="med-hero" title="جلسة تأمل">
            <p class="med-big">
              <span class="visually-hidden">مدة الجلسة: </span>
              <span class="med-num num">{shown.number}</span> <span class="med-unit">{shown.unit}</span>
            </p>
            <StillLine p={0} marks={marks} label={`معاينة الجلسة: ${fmt.stat(choice.minutes, 'minute')}`} />
            <div class="med-controls">
              <Segmented label="المدة بالدقائق" showLabel options={durationOptions} value={isChip ? String(choice.minutes) : ''} onChange={pickChip} />
              <Disclosure summary="مدة أخرى" defaultOpen={!isChip}>
                <Field
                  label="مدة أخرى بالدقائق"
                  type="number"
                  inputMode="numeric"
                  value={custom}
                  onInput={typeCustom}
                  hint={rangeText}
                  error={typed.invalid ? rangeText : undefined}
                />
              </Disclosure>
              <Segmented
                label="جرس الفاصل"
                showLabel
                options={bellOptions}
                value={choice.bell}
                onChange={(bell: BellChoice) => change({ bell })}
              />
              {every5Off && (
                <p class="med-note" id={every5Reason}>
                  «كل 5 دقائق» يحتاج جلسة أطول من 5 دقائق.
                </p>
              )}
              <Switch
                label="صوت الجرس"
                hint="عند الإيقاف تبقى علامة الجرس على الخط."
                checked={choice.sound}
                onChange={(sound) => change({ sound })}
              />
            </div>
            <div class="med-actions">
              <button ref={startRef} type="button" class="btn btn-primary med-start" disabled={typed.invalid || elsewhere || running} onClick={start}>
                بدء التأمل
              </button>
              {elsewhere && <p class="med-note">{OTHER_RUNNING}</p>}
              {running && (
                <p class="med-note">
                  جلسة تأمل جارية الآن، <a href="/meditate/session">العودة إلى الجلسة</a>
                </p>
              )}
              <p class="med-not-treatment">التأمل تمرين انتباه، لا بديل عن رعاية مختص.</p>
              <p class="med-safety">{SAFETY_TEXT}</p>
              {!online && <p class="med-note">الجلسة نفسها تعمل بلا اتصال، ويتحدّث الأسبوع عند عودة الاتصال.</p>}
            </div>
          </HeroCard>
          {store.saved !== null && (
            <output class="med-saved">
              {store.saved.offline ? 'حُفظت الجلسة على هذا الجهاز وتُرسل عند عودة الاتصال.' : 'حُفظت الجلسة.'}
            </output>
          )}
        </div>
        <div class="med-side">
          <Guide />
          <RecentSessions sessions={sessions} loading={query.state === 'loading'} />
          <Card title="هذا الأسبوع" class="med-week">
            <StateFrame
              state={query.state}
              stale={query.stale}
              empty={query.state !== 'loading' && sessions.length === 0}
              emptyText="لا جلسات بعد."
              emptyAction={<Button onClick={() => startRef.current?.focus()}>بدء جلسة</Button>}
              onRetry={query.reload}
              skeleton={
                <div class="med-week-skeleton">
                  <Skeleton blockSize="48px" inlineSize="40%" />
                  <Skeleton inlineSize="60%" />
                </div>
              }
            >
              <p class="med-week-total">
                <span class="med-num num">{weekFigure.number}</span> <span class="med-unit">{weekFigure.unit}</span>
              </p>
              <dl class="med-facts">
                <div>
                  <dt>الجلسات</dt>
                  <dd>{fmt.count(sessionsOfWeek, 'session')}</dd>
                </div>
                <div>
                  <dt>أيام فيها جلسة</dt>
                  <dd>{fmt.count(weekDays(sessions, today, weekStart), 'day')}</dd>
                </div>
              </dl>
            </StateFrame>
          </Card>
        </div>
      </div>
    </div>
  );
}
