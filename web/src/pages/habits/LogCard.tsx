// «السجل» (V3-08, §3.6): today and the seven days before it, today first, each with what it holds, and «تعديل» (or
// «تسجيل» on a day with nothing) on each past scheduled day to log it or put another amount or a skip in its place (this is also how a missed day is
// logged: the separate «تسجيل يوم فائت» card was folded in here). The server keeps one log per habit and day, so a
// new log replaces the old one; it takes a day up to a week back.

import { useEffect, useId, useRef, useState } from 'preact/hooks';

import type { LogHabitInput } from '../../data/events';
import type { HabitLogOut } from '../../data/pending';
import { fromOrdinal, toOrdinal } from '../../domain/days';
import { isScheduled } from '../../domain/periods';
import { WEEKDAYS } from '../../habits/days';
import { habitSpecOf } from '../../habits/spec';
import type { HabitOut } from '../../habits/types';
import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { MISSED_DAYS } from './detail-parts';

const UNIT_WORD: Record<string, string> = { min: 'دقيقة', hour: 'ساعة', session: 'جلسة', '': 'مرة' };
/** The note a rest queues («يوم راحة: سفر», `index.tsx`): its reason is said on the row. */
const REST_PREFIX = 'يوم راحة: ';

export interface LogCardProps {
  habit: HabitOut;
  logs: readonly HabitLogOut[];
  today: string;
  inForce: boolean;
  /** Logs the day; the page says it and offers «تراجع». Null: nothing was queued (the editor stays open). */
  onLog(input: LogHabitInput & { day: string }): Promise<string | null>;
}

function weekdayOf(day: string): string {
  return WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()] ?? '';
}

/** A rest, with its reason when it has one. */
function restWords(log: HabitLogOut): string {
  const reason = log.note?.startsWith(REST_PREFIX) ? log.note.slice(REST_PREFIX.length) : '';
  return reason ? `راحة · ${reason}` : 'راحة';
}

/** A day of an abstain habit: a slip, or clean. */
function abstainWords(log: HabitLogOut | undefined, day: string, today: string, scheduled: boolean): string {
  if (log?.status === 'done') return 'انزلاق';
  if (!scheduled) return 'غير مجدول';
  return day === today ? 'نظيف حتى الآن' : 'نظيف';
}

/** A day logged done: «أُنجزت», or the amount against the target («· جارية» today while short of it). */
function doneWords(habit: HabitOut, log: HabitLogOut, day: string, today: string): string {
  if (habit.kind === 'boolean') return 'أُنجزت';
  const value = Number(log.value ?? 0);
  const words = `${fmt.num(value)} من ${fmt.num(habit.target_per_period)} ${UNIT_WORD[habit.unit] ?? 'مرة'}`;
  return day === today && value < habit.target_per_period ? `${words} · جارية` : words;
}

/** What a day holds, in words, without blame: a day with nothing logged is «لا تسجيل», never a miss. */
export function dayWords(habit: HabitOut, log: HabitLogOut | undefined, day: string, today: string, scheduled: boolean): string {
  if (log?.status === 'skip') return 'تخطٍّ';
  if (log?.status === 'vacation') return restWords(log);
  if (habit.polarity === 'abstain') return abstainWords(log, day, today, scheduled);
  if (log?.status === 'done') return doneWords(habit, log, day, today);
  if (!scheduled) return 'غير مجدول';
  return day === today ? 'لم يُسجَّل بعد' : 'لا تسجيل';
}

export function LogCard({ habit, logs, today, inForce, onLog }: LogCardProps) {
  const [editing, setEditing] = useState<string | null>(null);
  // The day whose «تعديل» takes the focus back when its editor closes (the button is gone while it is open).
  const [back, setBack] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (back === null || editing !== null) return;
    list.current?.querySelector<HTMLButtonElement>(`[data-day="${back}"]`)?.focus();
    setBack(null);
  }, [back, editing]);
  const close = (day: string): void => {
    setEditing(null);
    setBack(day);
  };
  const spec = habitSpecOf(habit, today);
  const byDay = new Map(logs.filter((l) => l.habit_code === habit.code).map((l) => [l.day, l]));
  // today and every day a past log can reach: «تسجيل» on a day with nothing is how a missed day is logged
  const days = Array.from({ length: MISSED_DAYS + 1 }, (_, i) => fromOrdinal(toOrdinal(today) - i));
  return (
    <Card title="السجل">
      <ul class="log-days" ref={list}>
        {days.map((day) => {
          const scheduled = day >= habit.start_day && isScheduled(day, spec);
          const editable = inForce && habit.polarity !== 'abstain' && day !== today && scheduled;
          // a day that holds a log is changed («تعديل»); a day with nothing is logged («تسجيل»)
          const verb = byDay.has(day) ? 'تعديل' : 'تسجيل';
          return (
            <li key={day} class="log-day">
              <div class="log-day-row">
                <span class="log-day-name">{day === today ? 'اليوم' : `${weekdayOf(day)} ${fmt.dayShort(day)}`}</span>
                <span class="log-day-what">{dayWords(habit, byDay.get(day), day, today, scheduled)}</span>
                {editable && editing !== day && (
                  <button type="button" class="btn btn-quiet log-day-edit" data-day={day} aria-label={`${verb} ${fmt.day(day)}`} onClick={() => setEditing(day)}>
                    {verb}
                  </button>
                )}
              </div>
              {editing === day && (
                <DayEdit
                  habit={habit}
                  day={day}
                  verb={verb}
                  onCancel={() => close(day)}
                  onSave={async (input) => {
                    const eventId = await onLog({ ...input, day });
                    if (eventId === null) return;
                    close(day);
                  }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function DayEdit(props: { habit: HabitOut; day: string; verb: string; onSave(input: LogHabitInput): Promise<void>; onCancel(): void }) {
  const { habit, day, verb, onSave, onCancel } = props;
  const counted = habit.kind !== 'boolean';
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const valueId = useId();
  // opened from its row's «تعديل», which is gone now: the focus goes to the first field of the editor
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input, button')?.focus();
  }, []);
  const save = (): void => {
    if (!counted) {
      void onSave({ status: 'done' });
      return;
    }
    const amount = Number(value);
    if (!(Number.isFinite(amount) && amount > 0)) {
      setError('المقدار مطلوب، وأكبر من صفر.');
      return;
    }
    setError('');
    void onSave({ status: 'done', value: amount });
  };
  return (
    <div class="log-day-edit-form" role="group" aria-label={`${verb} ${fmt.day(day)}`} ref={form}>
      {counted && (
        <div class="field">
          <label class="field-label" for={valueId}>
            {`المقدار (${UNIT_WORD[habit.unit] ?? 'مرة'})`}
          </label>
          <input
            class="field-input"
            id={valueId}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={value}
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
        <Button onClick={save}>حفظ اليوم</Button>
        <Button onClick={() => void onSave({ status: 'skip' })}>تخطّي هذا اليوم</Button>
        <Button onClick={onCancel}>إلغاء</Button>
      </div>
    </div>
  );
}
