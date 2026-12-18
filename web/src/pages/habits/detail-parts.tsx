// The parts of a habit's own page that act on it (V3-08, plan §3.6): «اليوم» (log, +n, undo, skip, rest), a missed
// day of the last week, and «الخطة» (the goal it serves, by title, changed from here). The page passes the data and
// the actions; these parts hold only their own form state.

import { useId, useState } from 'preact/hooks';

import { Ring } from '../../charts/Ring';
import type { LogHabitInput } from '../../data/events';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import { isScheduled } from '../../domain/periods';
import type { GoalsOut } from '../../goals/types';
import { resolveGoal, titleOf } from '../../goals/target';
import { STEP } from '../../habits/HabitRow';
import { setHabitGoal } from '../../habits/save';
import { habitSpecOf } from '../../habits/spec';
import type { HabitOut } from '../../habits/types';
import type { HabitTodayItem } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog } from '../../ui/Dialog';
import { GoalPicker } from './GoalPicker';

/** How far back a missed day can be logged: the server takes a day up to 7 days back (MAX_BACKDATE_DAYS). */
export const MISSED_DAYS = 7;

const UNIT_WORD: Record<string, string> = { min: 'دقيقة', hour: 'ساعة', session: 'جلسة', '': 'مرة' };

export interface TodayCardProps {
  item: HabitTodayItem;
  /** The habit is scheduled and in force today. */
  live: boolean;
  /** It holds nothing today, so a rest day can cover it. */
  canRest: boolean;
  /** The neutral line of a skip or a rest already logged today. */
  restLine?: string;
  onTick(): void;
  onAdd(step: number): void;
  onUntick(): void;
  onSkip(): void;
  onRest(): void;
}

/** «اليوم»: log the habit, add to its amount, take today's log back, skip it or rest. */
export function TodayCard({ item, live, canRest, restLine, onTick, onAdd, onUntick, onSkip, onRest }: TodayCardProps) {
  const { habit } = item;
  const quick = habit.kind === 'boolean' || habit.polarity === 'abstain' ? undefined : STEP[habit.unit];
  const done = item.statusToday === 'done';
  const tickWord = habit.polarity === 'abstain' ? 'تسجيل انزلاق' : 'تسجيل اليوم';
  const ringLabel = habit.period === 'week' ? 'تقدّم الأسبوع' : habit.period === 'month' ? 'تقدّم الشهر' : 'تقدّم اليوم';
  return (
    <Card title="اليوم">
      <div class="today-ring-row">
        <Ring value={item.progress.completion} label={ringLabel} size={88} />
        <div class="today-ring-actions">
          <div class="detail-actions">
            {!done && (
              <Button disabled={!live || item.statusToday !== null} onClick={onTick}>
                {tickWord}
              </Button>
            )}
            {quick && (
              <Button disabled={!live || (item.statusToday !== null && !done)} onClick={() => onAdd(quick.step)}>
                {`+${fmt.num(quick.step)} ${quick.noun}`}
              </Button>
            )}
            {done && <Button onClick={onUntick}>إلغاء تسجيل اليوم</Button>}
            <Button disabled={!live} onClick={onSkip}>
              تخطي اليوم
            </Button>
            <Button disabled={!canRest} onClick={onRest}>
              يوم راحة
            </Button>
          </div>
          {restLine && <p class="detail-note">{restLine}</p>}
          {live && !canRest && !restLine && <p class="detail-note">يوم الراحة متاح لعادة لم يُسجَّل فيها شيء اليوم.</p>}
        </div>
      </div>
    </Card>
  );
}

/** The days a missed day can be logged for: yesterday back to seven days ago, on the days the habit was scheduled
 *  (within its start and end days). */
export function missedDays(habit: HabitOut, today: string): string[] {
  const spec = habitSpecOf(habit, today);
  const days: string[] = [];
  for (let back = 1; back <= MISSED_DAYS; back += 1) {
    const day = fromOrdinal(toOrdinal(today) - back);
    if (isScheduled(day, spec)) days.push(day);
  }
  return days;
}

export interface MissedDayCardProps {
  habit: HabitOut;
  today: string;
  /** The habit is in force (not archived, ended or yet to start). */
  inForce: boolean;
  /** Queues the log of a past day (the page's hook, `logPast`); its outbox id, or null when nothing was queued. */
  onLog(input: LogHabitInput & { day: string }): Promise<string | null>;
  /** After the log is queued, with its outbox event: the page says it in its toast with «تراجع». */
  onLogged(day: string, eventId: string): void;
}

/** «تسجيل يوم فائت»: a done day of the last week, with its amount for a count or a duration. The server keeps one log
 *  per habit and day, so this replaces what that day held. */
export function MissedDayCard({ habit, today, inForce, onLog, onLogged }: MissedDayCardProps) {
  const days = missedDays(habit, today);
  const [day, setDay] = useState<string>(days[0] ?? '');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const dayId = useId();
  const valueId = useId();
  const counted = habit.kind !== 'boolean';
  const unit = UNIT_WORD[habit.unit] ?? 'مرة';
  if (days.length === 0) {
    return (
      <Card title="تسجيل يوم فائت">
        <p class="detail-note">لا يوم مجدول في الأسبوع الماضي.</p>
      </Card>
    );
  }
  const submit = async (): Promise<void> => {
    const chosen = days.includes(day) ? day : (days[0] as string);
    const amount = Number(value);
    if (counted && !(Number.isFinite(amount) && amount > 0)) {
      setError('المقدار مطلوب، وأكبر من صفر.');
      return;
    }
    setError('');
    const eventId = await onLog(counted ? { status: 'done', value: amount, day: chosen } : { status: 'done', day: chosen });
    if (eventId === null) return;
    setValue('');
    onLogged(chosen, eventId);
  };
  return (
    <Card title="تسجيل يوم فائت">
      <div class="field">
        <label class="field-label" for={dayId}>
          اليوم الفائت
        </label>
        <select class="field-input" id={dayId} value={day} disabled={!inForce} onChange={(event) => setDay(event.currentTarget.value)}>
          {days.map((d) => (
            <option key={d} value={d}>
              {fmt.day(d)}
            </option>
          ))}
        </select>
      </div>
      {counted && (
        <div class="field">
          <label class="field-label" for={valueId}>
            {`المقدار (${unit})`}
          </label>
          <input
            class="field-input"
            id={valueId}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={value}
            disabled={!inForce}
            aria-invalid={error ? 'true' : undefined}
            onInput={(event) => setValue(event.currentTarget.value)}
          />
        </div>
      )}
      {error && (
        <p class="field-error" role="alert">
          {error}
        </p>
      )}
      <div class="detail-actions">
        <Button disabled={!inForce} onClick={() => void submit()}>
          تسجيل اليوم الفائت
        </Button>
      </div>
      <p class="detail-note">يحل محل ما سُجّل في ذلك اليوم. ولا يُسجَّل أبعد من أسبوع.</p>
    </Card>
  );
}

/** The goal a habit serves, by its title (never its raw code): its link if it has one, else its outcome. */
export function goalOf(habit: Pick<HabitOut, 'goal_ref' | 'outcome'>, goals: GoalsOut | undefined): string | null {
  const ref = habit.goal_ref ?? habit.outcome;
  if (ref === null || goals === undefined) return null;
  const target = resolveGoal(goals, ref);
  return target === undefined ? null : titleOf(target);
}

export interface PlanCardProps {
  habit: HabitOut;
  goals: GoalsOut | undefined;
  online: boolean;
  /** After the goal is saved: the page reads the habit again. */
  onSaved(): void;
}

/** «الخطة»: the goal the habit serves, and linking, changing or unlinking it from here. */
export function PlanCard({ habit, goals, online, onSaved }: PlanCardProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const linked = habit.goal_ref !== null;
  const title = goalOf(habit, goals);
  const save = async (ref: string | null): Promise<void> => {
    setBusy(ref ?? '');
    const message = await setHabitGoal(habit.code, ref);
    setBusy(null);
    setError(message);
    if (message === '') {
      setOpen(false);
      onSaved();
    }
  };
  return (
    <Card title="الخطة">
      <p class="detail-anchor">{linked || habit.outcome !== null ? (title ?? 'مرتبطة بهدف') : 'لا هدف مرتبط'}</p>
      <div class="detail-actions">
        <Button disabled={!online || busy !== null} onClick={() => setOpen(true)}>
          {linked ? 'تغيير الهدف' : 'ربط بهدف'}
        </Button>
        {linked && (
          <Button disabled={!online || busy !== null} onClick={() => void save(null)}>
            فك الربط
          </Button>
        )}
      </div>
      {!online && <p class="detail-note">يحتاج تغيير الهدف إلى اتصال.</p>}
      {error && !open && (
        <p class="field-error" role="alert">
          {error}
        </p>
      )}
      <Dialog open={open} title="ربط العادة بهدف" onClose={() => setOpen(false)}>
        <GoalPicker selected={habit.goal_ref} busy={busy} showCodes={false} onPick={(ref) => void save(ref)} />
        {error && (
          <p class="field-error" role="alert">
            {error}
          </p>
        )}
      </Dialog>
    </Card>
  );
}
