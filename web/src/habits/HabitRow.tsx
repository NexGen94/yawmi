import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { CheckRow } from '../ui/CheckRow';
import { MoreMenu } from '../ui/MoreMenu';
import { Badge } from '../ui/Badge';
import { fmt } from '../lib/format';
import { amount, lateWord, PERIOD_WORD } from './amount';
import { strengthParts } from './strength-words';
import { isCleanToday, isDoneToday, polarityOf, roundUpNeed, type HabitTodayItem } from './useHabitsToday';
import type { HabitUnit } from './types';
import './habit-row.css';

export interface HabitRowProps {
  item: HabitTodayItem;
  /** The check mark: logs the habit done (a count or duration: today's share). */
  onTick(): void;
  /** The «+5» button: adds `step` to the day's value. The page adds to the latest value, so two
   *  quick taps add up; the row never sends a total it computed from its own render. */
  onAdd(step: number): void;
  /** A tap on a row that is already done: takes the log back if it is unsent, else says so. */
  onUntick(): void;
  onSkip(): void;
  /** The habits page: also says what the state is («تحقق هدف الفترة») and flags a late habit. */
  showState?: boolean;
  /** The habit's strength in [0, 1]: draws one quiet line in words under the row ("قوية بنسبة 77%"). Off by
   *  default, so the habits pages stay as they are (W10 turns its own variant on). */
  strength?: number | null;
  /** A quiet celebration after the person's own tick: a soft ring and one pulse of the mark (m11). Off by default. */
  celebrate?: boolean;
  /** The title of the goal the habit serves: one quiet «لأجل …» line beside the strength (m7). Off by default. */
  why?: string | null;
  /** Anything the page puts at the foot of the row (the board's week strip). The row stays presentational. */
  footer?: ComponentChildren;
  /** The home card of v3 (V3-04): one action on the row, «تخطي» and «التفاصيل» behind «⋯». Off by default, so the
   *  habits page keeps its row as it is. */
  menu?: boolean;
}

/** The quick increment of a count or duration habit, and how it is read aloud. */
export const STEP: Record<HabitUnit, { step: number; noun: string }> = {
  min: { step: 5, noun: 'دقائق' },
  hour: { step: 0.5, noun: 'ساعة' },
  session: { step: 1, noun: 'جلسة' },
  '': { step: 1, noun: 'مرة' },
};

/** Keeps a phrase whole when a note wraps. */
const NBSP = String.fromCharCode(0xa0);

const DONE_UNSENT = 'التسجيل لم يُرسل بعد؛ النقر يتراجع عنه';
const DONE_SENT = 'التسجيل مُرسل؛ التصحيح بتخطي اليوم';

/** The second line of a build habit: the status of today, then the progress of the period. */
function buildNote(item: HabitTodayItem): string | undefined {
  const { habit, progress, statusToday } = item;
  const parts: string[] = [];
  if (statusToday === 'skip') parts.push('متخطّاة اليوم');
  if (statusToday === 'vacation') parts.push('يوم راحة اليوم');
  if (habit.kind === 'boolean' && habit.period === 'day') return parts[0];
  const unit: HabitUnit = habit.kind === 'boolean' ? '' : habit.unit;
  parts.push(`${fmt.num(progress.done)} من ${amount(progress.target, unit, 'after')} ${PERIOD_WORD[habit.period]}`);
  if (habit.period !== 'day' && !progress.reached && progress.needPerDay > 0) {
    // Non-breaking spaces keep the phrase whole when the note wraps.
    parts.push(`المطلوب${NBSP}يومياً:${NBSP}${amount(roundUpNeed(progress.needPerDay, unit), unit).replace(' ', NBSP)}`);
  }
  return parts.join(' · ');
}

/** A habit that is not in force today has no actions: the row says why. Upcoming and archived say it
 *  in a badge (design 9.1); the rest in the note. */
function staticNote(item: HabitTodayItem): string | undefined {
  switch (item.state) {
    case 'archived':
    case 'upcoming':
      return undefined;
    case 'ended':
      return 'انتهت مدتها';
    default:
      return 'غير مجدولة اليوم';
  }
}

function stateBadge(item: HabitTodayItem): string | undefined {
  if (item.state === 'archived') return 'مؤرشفة';
  if (item.state === 'upcoming') return `تبدأ في ${fmt.day(item.habit.start_day)}`;
  return undefined;
}

/** Whether the habit can be logged today: in force, and scheduled today. */
export function loggableToday(item: HabitTodayItem): boolean {
  return item.dueToday && item.state !== 'archived' && item.state !== 'upcoming' && item.state !== 'ended';
}

/** The identity sentence (design 4, feature 11), on its own line under the title. */
function withIdentity(item: HabitTodayItem, text: string | undefined): ComponentChildren | undefined {
  const identity = item.habit.identity_text;
  if (!identity) return text;
  return (
    <>
      <span class="habit-identity">{identity}</span>
      {text}
    </>
  );
}

function badgesOf(item: HabitTodayItem, showState: boolean): ComponentChildren | undefined {
  // V3-08: no raw outcome code (`G-…`) on a row; the goal is named by its title in the «لأجل …» line (`why`).
  const outcome = null;
  // A weekly habit is «late» against its pace, not against a day: «دون وتيرة الأسبوع».
  const late = showState && item.state === 'late' ? <Badge tone="late">{lateWord(item.habit.period)}</Badge> : null;
  const word = stateBadge(item);
  const dormant = word ? <Badge>{word}</Badge> : null;
  if (!outcome && !late && !dormant) return undefined;
  return (
    <span class="habit-badges">
      {late}
      {dormant}
      {outcome}
    </span>
  );
}

/** The second line of an abstain habit. No need per day: it has nothing to reach. Under a label that
 *  already says «اليوم» (the detail page), `dated: false` leaves the day out of the words. */
export function abstainNote(item: HabitTodayItem, { dated = true }: { dated?: boolean } = {}): string {
  const day = dated ? ' اليوم' : '';
  if (item.statusToday === 'done') return `انزلاق مسجَّل${day}`;
  if (item.statusToday === 'skip') return `متخطّاة${day}`;
  if (item.statusToday === 'vacation') return `يوم راحة${day}`;
  return isCleanToday(item) ? `نظيف${day}` : `لا تسجيل${day}`;
}

/** The quiet line of a habit's strength and of the goal it serves: words, never a verdict. The percentage is
 *  isolated left to right, and the goal's title is isolated as it came. Nothing when neither is given. */
function StrengthLine({ value, why }: { value?: number | null; why?: string | null }) {
  const hasStrength = typeof value === 'number';
  const goal = why ? why : null;
  if (!hasStrength && goal === null) return null;
  const { lead, percent } = hasStrength ? strengthParts(value) : { lead: '', percent: null };
  return (
    <p class="habit-strength">
      {hasStrength && lead}
      {percent !== null && (
        <>
          {' '}
          <bdi dir="ltr">{percent}</bdi>
        </>
      )}
      {hasStrength && goal !== null && ' · '}
      {goal !== null && (
        <span class="habit-why">
          {'لأجل '}
          <bdi>{goal}</bdi>
        </span>
      )}
    </p>
  );
}

/** Strength is for a habit in force: an archived, ended or upcoming one has none to show. */
const hasStrength = (item: HabitTodayItem): boolean => item.state !== 'archived' && item.state !== 'ended' && item.state !== 'upcoming';

/** The strength a row shows: none for a habit not in force. */
const strengthOf = (item: HabitTodayItem, strength: number | null | undefined): number | null | undefined => (hasStrength(item) ? strength : null);

/** Under a done row: whether its log has left the device. */
const doneHint = (item: HabitTodayItem): string | undefined => {
  if (!isDoneToday(item)) return undefined;
  return item.unsent ? DONE_UNSENT : DONE_SENT;
};

/** The note of a build row: the period's goal met (with `showState`), then its progress. */
const progressNoteOf = (item: HabitTodayItem, showState: boolean): string | undefined =>
  [showState && item.state === 'done' ? 'تحقق هدف الفترة' : undefined, buildNote(item)].filter(Boolean).join(' · ') || undefined;

/** One habit due today: the check mark, the title and progress, the outcome code, and the quick
 *  actions. An abstain habit has no check mark: its row says «نظيف اليوم», and one tap on
 *  «تسجيل انزلاق» logs the slip. */
export function HabitRow({ item, onTick, onAdd, onUntick, onSkip, showState = false, strength, celebrate = false, why, footer, menu = false }: HabitRowProps) {
  const { habit } = item;
  // The celebration lasts 1.3 s from the person's own tick (never from data arriving): a class on the row.
  const [cele, setCele] = useState(false);
  useEffect(() => {
    if (!cele) return;
    const timer = setTimeout(() => setCele(false), 1300);
    return () => clearTimeout(timer);
  }, [cele]);
  const badge = badgesOf(item, showState);
  // The way to the habit's page: its detail, editing, reminders and archive (R-handover B-1). A link
  // beside the actions, never around the row, so the check mark and the buttons keep their own names.
  // Its name starts with the word on screen (WCAG 2.5.3, label in name): a voice command «التفاصيل» finds it.
  const details = (
    <a class="habit-act habit-details" href={`/habits/${encodeURIComponent(habit.code)}`} aria-label={`التفاصيل: ${habit.title_ar}`}>
      التفاصيل
    </a>
  );
  const skip = (
    <button type="button" class="habit-act habit-skip" aria-label={`تخطي ${habit.title_ar}`} onClick={onSkip}>
      تخطي
    </button>
  );
  // With `menu`, the two less used actions sit behind «⋯»; the names stay the same, so a voice command finds them.
  const rest = menu ? (
    <MoreMenu label={`خيارات: ${habit.title_ar}`}>
      {skip}
      {details}
    </MoreMenu>
  ) : (
    <>
      {skip}
      {details}
    </>
  );

  const body = (note: ComponentChildren | undefined, markClass: string) => (
    <div class="habit-abstain-body">
      <span class={markClass} aria-hidden="true" />
      <span class="check-text">
        <span class="check-label" title={habit.title_ar}>
          <bdi>{habit.title_ar}</bdi>
        </span>
        {habit.identity_text && <span class="check-note habit-identity">{habit.identity_text}</span>}
        {note && <span class="check-note">{note}</span>}
      </span>
      {badge}
    </div>
  );

  if (!loggableToday(item)) {
    return (
      <li class="habit-row habit-static" data-code={habit.code}>
        {body(staticNote(item), 'habit-abstain-mark')}
        <div class="habit-actions">{details}</div>
        <StrengthLine value={strengthOf(item, strength)} why={why} />
        {footer}
      </li>
    );
  }

  if (polarityOf(habit) === 'abstain') {
    const clean = isCleanToday(item);
    return (
      <li class="habit-row habit-abstain" data-code={habit.code}>
        {body(abstainNote(item), clean ? 'habit-abstain-mark habit-abstain-clean' : 'habit-abstain-mark')}
        <div class="habit-actions">
          {item.statusToday !== 'done' && (
            <button type="button" class="habit-act habit-plus" aria-label={`تسجيل انزلاق: ${habit.title_ar}`} onClick={onTick}>
              تسجيل انزلاق
            </button>
          )}
          {rest}
        </div>
        <StrengthLine value={strengthOf(item, strength)} why={why} />
        {footer}
      </li>
    );
  }

  const quick = habit.kind === 'boolean' ? undefined : STEP[habit.unit];
  return (
    <li class={cele ? 'habit-row habit-cele' : 'habit-row'} data-code={habit.code} data-done={isDoneToday(item) ? 'true' : undefined}>
      <CheckRow
        checked={isDoneToday(item)}
        label={habit.title_ar}
        note={withIdentity(item, progressNoteOf(item, showState))}
        badge={badge}
        hint={doneHint(item)}
        // A tap on a done row never does nothing: it takes an unsent log back, else it says so.
        onToggle={(next) => {
          if (!next) return onUntick();
          onTick();
          if (celebrate) setCele(true);
        }}
      />
      <div class="habit-actions">
        {quick && (
          <button
            type="button"
            class="habit-act habit-plus"
            aria-label={`+${fmt.num(quick.step)} ${quick.noun} · ${habit.title_ar}`}
            onClick={() => onAdd(quick.step)}
          >
            <bdi dir="ltr">+{fmt.num(quick.step)}</bdi>
          </button>
        )}
        {rest}
      </div>
      <StrengthLine value={strengthOf(item, strength)} why={why} />
      {footer}
    </li>
  );
}
