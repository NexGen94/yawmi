// The parts of a habit's own page that act on it (V3-08, plan §3.6): «اليوم» (log, +n, undo, skip, rest, with the ring
// of its period) and «الخطة» (the goal it serves, by title, changed from here). The page passes the data and
// the actions; these parts hold only their own form state. A missed day is logged from «السجل» (`LogCard.tsx`).

import { useState } from 'preact/hooks';

import { Ring } from '../../charts/Ring';
import type { GoalsOut } from '../../goals/types';
import { resolveGoal, titleOf } from '../../goals/target';
import { amount } from '../../habits/amount';
import { STEP } from '../../habits/HabitRow';
import { setHabitGoal } from '../../habits/save';
import type { HabitOut } from '../../habits/types';
import { countsInRing, type HabitTodayItem } from '../../habits/useHabitsToday';
import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Dialog } from '../../ui/Dialog';
import { GoalPicker } from './GoalPicker';

/** How far back a missed day can be logged: the server takes a day up to 7 days back (MAX_BACKDATE_DAYS). */
export const MISSED_DAYS = 7;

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
        {countsInRing(habit) && (
          // the ring keeps its share in its name; its middle says the amount in the habit's unit (prototype V3-00)
          <div class="today-ring">
            <Ring value={item.progress.completion} label={ringLabel} size={104} figure={false} />
            <span class="today-ring-amount" aria-hidden="true">
              {`${fmt.num(item.progress.done)} من ${amount(item.progress.target, habit.kind === 'boolean' ? '' : habit.unit, 'after')}`}
            </span>
          </div>
        )}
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
  // a habit linked by its outcome alone names that goal, so it can be changed or unlinked as well
  const linked = habit.goal_ref !== null || habit.outcome !== null;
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
      <p class="detail-anchor">{linked ? (title ?? 'مرتبطة بهدف') : 'لا هدف مرتبط'}</p>
      {habit.system ? (
        // the server keeps a system habit's goal as it is (409): nothing here offers to change it
        <p class="detail-note">عادة من النظام: هدفها ثابت.</p>
      ) : (
        <>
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
        </>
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
