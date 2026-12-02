import type { TargetedKeyboardEvent } from 'preact';
import { useId } from 'preact/hooks';

import type { HabitForm } from '../../habits/form';
import { timesPerWeek } from '../../habits/rhythm';
import { rowStep } from '../../ui/direction';
import { LockedGroup } from './LockedGroup';

/** The most a stepper reaches; a stored habit may hold more (up to 7) and shows it as it is. */
const STEPPER_MAX = 6;
const FALLBACK_TIMES = 3;

type Choice = 'every_day' | 'weekdays' | 'week';

export interface RhythmCardsProps {
  form: HabitForm;
  /** The weekly card (it changes the period) cannot be chosen: an abstain or an average habit is daily. */
  weeklyLocked: boolean;
  /** The day cards (they change the schedule) cannot be chosen: a system habit. */
  daysLocked: boolean;
  /** Said under the cards when one is locked (the same words the older controls say). */
  hint?: string;
  onChange(next: HabitForm): void;
}

/** What the form's period and schedule add up to; `null` for a shape the cards do not name (a month, or every N days). */
export function choiceOf(form: HabitForm): Choice | null {
  if (form.period === 'week') return 'week';
  if (form.period !== 'day') return null;
  if (form.schedule_kind === 'every_day') return 'every_day';
  if (form.schedule_kind === 'weekdays') return 'weekdays';
  return null;
}

/** A yes/no target must fit inside its period (a day takes 1), as the older period control brings it. */
function dailyTarget(form: HabitForm): number {
  return form.kind === 'boolean' ? 1 : form.target_per_period;
}

/** The target a stepper shows: the stored one while it is a count of times in a week (1 to 7), else the nearest. */
function timesOf(form: HabitForm): number {
  const n = Math.round(form.target_per_period);
  return Number.isFinite(n) ? Math.min(7, Math.max(1, n)) : FALLBACK_TIMES;
}

/**
 * «كم مرة؟»: the first choice of the editor, three radio cards: every day, chosen days, N times a week.
 * They set the fields the older controls set (`period`, `target_per_period`, `schedule_kind`,
 * `weekday_mask`) and nothing else. For a yes/no habit the weekly card also holds the count (a stepper
 * from 1 to 6); for a count or a duration habit it sets the period only, and the amount stays in its own field.
 */
export function RhythmCards({ form, weeklyLocked, daysLocked, hint, onChange }: RhythmCardsProps) {
  const id = useId();
  const choice = choiceOf(form);
  const boolean = form.kind === 'boolean';
  const times = timesOf(form);
  const locked = weeklyLocked || daysLocked;

  const pick = (next: Choice): void => {
    if (next === 'week') {
      if (form.period === 'week') return;
      onChange({
        ...form,
        period: 'week',
        target_per_period: boolean ? FALLBACK_TIMES : form.target_per_period,
        schedule_kind: 'every_day',
        weekday_mask: null,
        every_n: null,
        anchor_day: null,
      });
      return;
    }
    onChange({
      ...form,
      period: 'day',
      target_per_period: dailyTarget(form),
      schedule_kind: next,
      weekday_mask: next === 'weekdays' ? (form.weekday_mask ?? null) : null,
      every_n: null,
      anchor_day: null,
    });
  };

  const cards: { value: Choice; title: string; note: string; disabled: boolean }[] = [
    { value: 'every_day', title: 'كل يوم', note: 'عادة يومية', disabled: daysLocked || (form.period !== 'day' && weeklyLocked) },
    { value: 'weekdays', title: 'أيام محددة', note: 'تُختار بنفسها', disabled: daysLocked || (form.period !== 'day' && weeklyLocked) },
    {
      value: 'week',
      title: boolean && choice === 'week' ? timesPerWeek(times) : 'مرات في الأسبوع',
      note: 'مرونة بلا لوم',
      disabled: weeklyLocked,
    },
  ];
  // One tab stop: the checked card, or the first one that can be chosen when none is checked.
  const firstFree = cards.findIndex((c) => !c.disabled);
  const stop = cards.findIndex((c) => c.value === choice && !c.disabled);
  const tabbable = stop >= 0 ? stop : firstFree;

  const onKeyDown = (event: TargetedKeyboardEvent<HTMLButtonElement>, index: number): void => {
    const step = rowStep(event.key, event.currentTarget);
    if (step === 0) return;
    let next = index;
    for (let tries = 0; tries < cards.length; tries++) {
      next = (next + step + cards.length) % cards.length;
      if (!cards[next]?.disabled) break;
    }
    const target = cards[next];
    if (target === undefined || target.disabled || next === index) return;
    event.preventDefault();
    pick(target.value);
    event.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  const step = (delta: number): void => onChange({ ...form, target_per_period: Math.min(STEPPER_MAX, Math.max(1, times + delta)) });
  const showStepper = choice === 'week' && boolean;

  return (
    <LockedGroup label="كم مرة؟" locked={locked} hint={hint}>
      <div class="rhythm" role="radiogroup" aria-label="كم مرة؟">
        {cards.map((card, i) => {
          const checked = card.value === choice;
          const button = (
            <button
              type="button"
              role="radio"
              class="rhythm-card"
              aria-checked={checked ? 'true' : 'false'}
              aria-labelledby={`${id}-t${i}`}
              aria-describedby={`${id}-n${i}`}
              disabled={card.disabled}
              tabIndex={i === tabbable ? 0 : -1}
              onClick={() => pick(card.value)}
              onKeyDown={(event) => onKeyDown(event, i)}
            >
              <b id={`${id}-t${i}`}>{card.title}</b>
              <small id={`${id}-n${i}`}>{card.note}</small>
            </button>
          );
          // The stepper is the card's sibling, never inside it: a control inside a radio is invalid ARIA.
          if (card.value !== 'week') return <div key={card.value} class="rhythm-slot">{button}</div>;
          return (
            <div key={card.value} class="rhythm-slot rhythm-week" data-on={checked ? 'true' : undefined}>
              {button}
              {showStepper && (
                <span class="rhythm-step">
                  <button type="button" class="icon-btn" aria-label="أقل بمرة" disabled={weeklyLocked || times <= 1} onClick={() => step(-1)}>
                    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                      <path d="M5 10h10" fill="none" stroke="currentColor" />
                    </svg>
                  </button>
                  <span class="rhythm-value" role="status" aria-live="polite" aria-atomic="true">
                    <span aria-hidden="true">{times}</span>
                    <span class="visually-hidden">{timesPerWeek(times)}</span>
                  </span>
                  <button type="button" class="icon-btn" aria-label="أكثر بمرة" disabled={weeklyLocked || times >= STEPPER_MAX} onClick={() => step(1)}>
                    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                      <path d="M5 10h10M10 5v10" fill="none" stroke="currentColor" />
                    </svg>
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </LockedGroup>
  );
}
