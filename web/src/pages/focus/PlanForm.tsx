import { useEffect, useId, useRef, useState } from 'preact/hooks';

import type { components } from '../../api/schema';
import { maskOf, WEEKDAYS } from '../../focus/format';
import { fmt } from '../../lib/format';
import { OFFLINE_NOTE } from '../../lib/notes';
import { Button } from '../../ui/Button';
import { Chips } from '../../ui/Chips';
import { Field } from '../../ui/Field';
import { focusFirstError } from '../../ui/focus-error';

type FocusPlanIO = components['schemas']['FocusPlanIO'];

/** A duration habit a plan can feed with its minutes. */
export interface HabitChoice {
  code: string;
  title: string;
}

export interface PlanFormProps {
  online: boolean;
  habits: HabitChoice[];
  /** The goal of the current link, when there is one: the plan can keep it. */
  goalRef: string | null;
  /** Sends the plan; resolves with a sentence when it was not saved. */
  onSave(plan: FocusPlanIO): Promise<string | null>;
}

const DAY_OPTIONS = WEEKDAYS.map((label, i) => ({ value: String(i), label }));

/** The fields that can refuse a value, each with the sentence said on it (R-handover M-18). */
type Problems = Partial<Record<'title' | 'minutes' | 'time', string>>;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** The form of a new plan: a title, minutes, and optionally favourite, days and time, a duration
 *  habit and the linked goal. Saving needs a connection (a setting call, design 13.1). */
export function PlanForm({ online, habits, goalRef, onSave }: PlanFormProps) {
  const habitId = useId();
  const [title, setTitle] = useState('');
  const [minutes, setMinutes] = useState('25');
  const [options, setOptions] = useState<string[]>([]);
  const [days, setDays] = useState<string[]>([]);
  const [time, setTime] = useState('');
  const [habit, setHabit] = useState('');
  // A refusal of the server: one alert beside the button. A refusal of a field is said on the field
  // (aria-invalid, aria-describedby), and focus goes to it (R-handover M-18).
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [refusals, setRefusals] = useState(0);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (refusals > 0) focusFirstError(formRef.current);
  }, [refusals]);
  /** A field changed: its own refusal goes. */
  const clear = (key: keyof Problems): void => setProblems((p) => (p[key] === undefined ? p : { ...p, [key]: undefined }));

  const check = (n: number): Problems => {
    if (title.trim() === '') return { title: 'العنوان مطلوب' };
    if (!Number.isInteger(n) || n < 5 || n > 240) return { minutes: `المدة من ${fmt.num(5)} إلى ${fmt.count(240, 'minute')}` };
    if ((days.length > 0) !== (time !== '')) return { time: 'الأيام والوقت معاً أو بدونهما' };
    if (time !== '' && !TIME.test(time)) return { time: 'الوقت غير صالح' };
    return {};
  };

  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const n = Number(fmt.latin(minutes.trim()));
    const found = check(n);
    setProblems(found);
    if (Object.keys(found).length > 0) {
      setError('');
      setRefusals((r) => r + 1);
      return;
    }
    setError('');
    setSaving(true);
    const plan: FocusPlanIO = {
      title_ar: title.trim(),
      minutes: n,
      favorite: options.includes('favorite'),
      active: true,
      ...(habit !== '' ? { habit_code: habit } : {}),
      ...(options.includes('goal') && goalRef !== null ? { goal_ref: goalRef } : {}),
      ...(days.length > 0 ? { weekday_mask: maskOf(days.map(Number)), start_time: time } : {}),
    };
    const failed = await onSave(plan);
    setSaving(false);
    if (failed !== null) return setError(failed);
    setTitle('');
    setOptions([]);
    setDays([]);
    setTime('');
    setHabit('');
  };

  const choices = [
    { value: 'favorite', label: 'مفضلة' },
    ...(goalRef !== null ? [{ value: 'goal', label: 'ربط بالهدف الحالي' }] : []),
  ];

  return (
    <form class="focus-form" noValidate ref={formRef} onSubmit={(e) => void submit(e)}>
      <Field label="عنوان الخطة" value={title} onInput={(v) => {
          clear('title');
          setTitle(v);
        }} maxLength={80} error={problems.title} />
      <Field
        label="الدقائق"
        // A text field with the numeric keyboard: a number field turns the digits of an Arabic
        // keyboard into an empty value, and the text is checked in `check` (R-handover m-5).
        type="text"
        inputMode="numeric"
        value={minutes}
        onInput={(v) => {
          clear('minutes');
          setMinutes(v);
        }}
        error={problems.minutes}
      />
      <Chips label="خيارات الخطة" options={choices} selected={options} onChange={setOptions} />
      <Chips
        label="أيام الكتلة"
        options={DAY_OPTIONS}
        selected={days}
        onChange={(next) => {
          clear('time');
          setDays(next);
        }}
      />
      <Field
        label="وقت البدء"
        type="time"
        value={time}
        onInput={(v) => {
          clear('time');
          setTime(v);
        }}
        error={problems.time}
      />
      {habits.length > 0 && (
        <div class="field">
          <label class="field-label" for={habitId}>
            عادة مدة مرتبطة
          </label>
          <select id={habitId} class="field-input" value={habit} onChange={(e) => setHabit(e.currentTarget.value)}>
            <option value="">بلا عادة</option>
            {habits.map((h) => (
              <option key={h.code} value={h.code}>
                {h.title}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && (
        <p class="field-error" role="alert">
          {error}
        </p>
      )}
      <div class="focus-actions">
        <Button type="submit" disabled={!online || saving}>
          حفظ الخطة
        </Button>
        {!online && <span class="focus-note">{OFFLINE_NOTE}</span>}
      </div>
    </form>
  );
}
