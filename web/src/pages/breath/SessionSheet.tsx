import { useEffect, useRef, useState } from 'preact/hooks';

import { MAX_MINUTES, MIN_MINUTES, type PatternCode, RATES, SAFETY_TEXT } from '../../breath/patterns';
import { cycle, phaseAt } from '../../breath/timing';
import { useNow, useReducedMotion } from '../../breath/useClock';
import { BreathBubble } from '../../charts/BreathBubble';
import { fmt } from '../../lib/format';
import { OFFLINE_NOTE } from '../../lib/notes';
import { PausedLine } from '../../shell/PausedLine';
import { Button } from '../../ui/Button';
import { Switch } from '../../ui/Switch';
import { Segmented } from '../../ui/Segmented';
import { Slider } from '../../ui/Slider';

export interface SheetChoice {
  rate: number;
  minutes: number;
  sound: boolean;
}

export interface SessionSheetProps {
  choice: SheetChoice;
  /** The chosen style: the preview of the bubble breathes at its timing. */
  pattern: PatternCode;
  onChange(patch: Partial<SheetChoice>): void;
  /** Another session or a test is running: the start is not offered. */
  disabled: boolean;
  /** The choices cannot be saved without a connection (a setting is never queued). */
  online: boolean;
  /** The save of the choices failed at the last start. */
  saveFailed: boolean;
  onStart(): void;
  startRef: { current: HTMLButtonElement | null };
}

const SOUND_LABEL = 'نغمة عند تبدّل المرحلة';

/** The sheet of one session before it starts: the rate, the length and the sound. «بدء» is the one
 *  prominent button of the page. */
/** A quiet preview of the bubble before the start (plan 3.10, section 8): it breathes at the timing of the chosen style
 *  and rate, from when it was drawn, and is still under reduced motion. Decoration only, hidden from assistive tech:
 *  the style is named in words beside it. */
function PreviewBubble({ pattern, rate }: { pattern: PatternCode; rate: number }) {
  const reduced = useReducedMotion();
  const [since] = useState(() => Date.now());
  const now = useNow(!reduced);
  const position = phaseAt(cycle(pattern, rate), reduced ? 0 : Math.max(0, now - since) / 1000);
  return (
    <div class="breath-preview" aria-hidden="true">
      <BreathBubble phase={position.phase} phaseSeconds={position.phaseSeconds} secondsLeft={position.secondsLeft} breaths={position.breaths} reduced={reduced} />
    </div>
  );
}

export function SessionSheet({ choice, pattern, onChange, disabled, online, saveFailed, onStart, startRef }: SessionSheetProps) {
  return (
    <div class="session-sheet">
      <PreviewBubble pattern={pattern} rate={choice.rate} />
      <Segmented
        label="الوتيرة (نفس في الدقيقة)"
        showLabel
        options={RATES.map((rate) => ({ value: String(rate), label: fmt.num(rate) }))}
        value={String(choice.rate)}
        onChange={(value) => onChange({ rate: Number(value) })}
      />
      <Slider
        label="المدة"
        min={MIN_MINUTES}
        max={MAX_MINUTES}
        value={choice.minutes}
        onChange={(minutes) => onChange({ minutes })}
        valueText={(minutes) => fmt.count(minutes, 'minute')}
        display={(minutes) => fmt.stat(minutes, 'minute')}
      />
      <Switch checked={choice.sound} onChange={(sound) => onChange({ sound })} label={SOUND_LABEL} />
      <div class="breath-actions">
        <button ref={startRef} type="button" class="btn btn-primary btn-start" disabled={disabled} onClick={onStart}>
          بدء
        </button>
        {!online && <span class="breath-hint">{`حفظ الاختيارات: ${OFFLINE_NOTE}`}</span>}
        {online && saveFailed && <span class="breath-hint">تعذّر حفظ الاختيارات</span>}
      </div>
      {/* the safety line sits under «بدء» (plan 3.10), not as a band at the top of the page */}
      <p class="breath-safety-line">{SAFETY_TEXT}</p>
    </div>
  );
}

const clock = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${fmt.num(Math.floor(total / 60))}:${fmt.num(total % 60, { minimumIntegerDigits: 2 })}`;
};

export interface SessionRunProps {
  pattern: PatternCode;
  rate: number;
  minutes: number;
  /** When the session began, by the clock. */
  startedMs: number;
  /** The ISO instant the session was paused from the session bar, or null while it runs: the clock stands. */
  pausedAt?: string | null;
  /** The session is over: the planned length is reached, or the end was asked for. `elapsedMs` is the
   *  time measured from the start. */
  onEnd(elapsedMs: number): void;
}

/** A session in progress: the bubble, the phase in words, what is left. Every number is computed
 *  from `startedMs` and the clock, so a tab that slept reads the right phase when it wakes, and a
 *  session never lasts longer than it was planned. */
// The tones are not played here: the pacing is the shell's (breath/run.ts), so it goes on when this page is not open.
export function SessionRun({ pattern, rate, minutes, startedMs, pausedAt = null, onEnd }: SessionRunProps) {
  const paused = pausedAt !== null;
  const ticking = useNow(!paused);
  // paused, the clock reads the moment it stood, and the bubble stops moving
  const now = paused ? Math.min(ticking, Date.parse(pausedAt)) : ticking;
  const reduced = useReducedMotion() || paused;
  const phases = cycle(pattern, rate);
  const plannedMs = minutes * 60_000;
  const elapsedMs = now - startedMs;
  const position = phaseAt(phases, elapsedMs / 1000);
  const over = elapsedMs >= plannedMs;

  const ended = useRef(false);
  const finish = (ms: number): void => {
    if (ended.current) return;
    ended.current = true;
    onEnd(ms);
  };
  useEffect(() => {
    if (over) finish(elapsedMs);
  });

  return (
    <div class="session-run">
      <BreathBubble
        phase={position.phase}
        phaseSeconds={position.phaseSeconds}
        secondsLeft={position.secondsLeft}
        breaths={position.breaths}
        reduced={reduced}
      />
      <p class="breath-left num">{`المتبقي ${clock(plannedMs - elapsedMs)}`}</p>
      {paused && <PausedLine />}
      <p class="breath-safety-line">{SAFETY_TEXT}</p>
      <Button onClick={() => finish((paused ? now : Date.now()) - startedMs)}>إنهاء</Button>
    </div>
  );
}
