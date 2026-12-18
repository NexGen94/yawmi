// «السجل» (V3-08, §3.6): the last seven days of a habit, today first, each with what it holds, and «تعديل» on each
// past scheduled day to put another amount or a skip in its place. The server keeps one log per habit and day, so a
// new log replaces the old one; it takes a day up to a week back.

import { useId, useState } from 'preact/hooks';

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
  onLog(input: LogHabitInput & { day: string }): Promise<string | null>;
  onLogged(day: string, eventId: string): void;
}

function weekdayOf(day: string): string {
  return WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()] ?? '';
}

/** What a day holds, in words, without blame: a day with nothing logged is «لا تسجيل», never a miss. */
export function dayWords(habit: HabitOut, log: HabitLogOut | undefined, day: string, today: string, scheduled: boolean): string {
  const counted = habit.kind !== 'boolean' && habit.polarity !== 'abstain';
  const unit = UNIT_WORD[habit.unit] ?? 'مرة';
  if (log?.status === 'skip') return 'تخطٍّ';
  if (log?.status === 'vacation') {
    const reason = log.note?.startsWith(REST_PREFIX) ? log.note.slice(REST_PREFIX.length) : '';
    return reason ? `راحة · ${reason}` : 'راحة';
  }
  if (habit.polarity === 'abstain') {
    if (log?.status === 'done') return 'انزلاق';
    return !scheduled ? 'غير مجدول' : day === today ? 'نظيف حتى الآن' : 'نظيف';
  }
  if (log?.status === 'done') {
    if (!counted) return 'أُنجزت';
    const value = Number(log.value ?? 0);
    const words = `${fmt.num(value)} من ${fmt.num(habit.target_per_period)} ${unit}`;
    return day === today && value < habit.target_per_period ? `${words} · جارية` : words;
  }
  if (!scheduled) return 'غير مجدول';
  return day === today ? 'لم يُسجَّل بعد' : 'لا تسجيل';
}

export function LogCard({ habit, logs, today, inForce, onLog, onLogged }: LogCardProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const spec = habitSpecOf(habit, today);
  const byDay = new Map(logs.filter((l) => l.habit_code === habit.code).map((l) => [l.day, l]));
  const days = Array.from({ length: MISSED_DAYS }, (_, i) => fromOrdinal(toOrdinal(today) - i));
  return (
    <Card title="السجل">
      <ul class="log-days">
        {days.map((day) => {
          const scheduled = day >= habit.start_day && isScheduled(day, spec);
          const editable = inForce && habit.polarity !== 'abstain' && day !== today && scheduled;
          return (
            <li key={day} class="log-day">
              <div class="log-day-row">
                <span class="log-day-name">{day === today ? 'اليوم' : `${weekdayOf(day)} ${fmt.dayShort(day)}`}</span>
                <span class="log-day-what">{dayWords(habit, byDay.get(day), day, today, scheduled)}</span>
                {editable && editing !== day && (
                  <button type="button" class="btn btn-quiet log-day-edit" aria-label={`تعديل ${fmt.day(day)}`} onClick={() => setEditing(day)}>
                    تعديل
                  </button>
                )}
              </div>
              {editing === day && (
                <DayEdit
                  habit={habit}
                  day={day}
                  onCancel={() => setEditing(null)}
                  onSave={async (input) => {
                    const eventId = await onLog({ ...input, day });
                    if (eventId === null) return;
                    setEditing(null);
                    onLogged(day, eventId);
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

function DayEdit(props: { habit: HabitOut; day: string; onSave(input: LogHabitInput): Promise<void>; onCancel(): void }) {
  const { habit, day, onSave, onCancel } = props;
  const counted = habit.kind !== 'boolean';
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const valueId = useId();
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
    <div class="log-day-edit-form" role="group" aria-label={`تعديل ${fmt.day(day)}`}>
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
