import { useId, useState } from 'preact/hooks';

import { Field } from '../../ui/Field';
import { ALERT_CUSTOM, ALERT_INVALID, ALERT_UNITS, type AlertUnit, alertWords, customMinutes, MAX_ALERT_MINUTES } from './alerts';

export const CUSTOM_WORDS = {
  option: 'مخصص…',
  amount: 'المدة',
  unit: 'الوحدة',
  hint: (minutes: string): string => `${alertWords(Number(minutes))}.`,
  invalid: `عدد صحيح من 1، والمدة قبل الموعد حتى 4 أسابيع (${MAX_ALERT_MINUTES} دقيقة).`,
} as const;

export interface AlertSelectProps {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange(value: string): void;
  /** Offers «مخصص…»: a number and a unit (minutes to weeks), up to the server's four weeks. Its value is
   *  the minutes, or `ALERT_INVALID` while the number is not one the server takes. */
  custom?: boolean;
  /** What was typed in «مخصص…» (shown or not, the number and the unit), held by the caller so a form
   *  that swaps drafts keeps it as typed (V3-06). Without it the field holds it itself. */
  raw?: AlertRaw;
  onRaw?(raw: AlertRaw): void;
}

/** What «مخصص…» holds as typed. */
export interface AlertRaw {
  own: boolean;
  amount: string;
  unit: AlertUnit;
}

export const NO_RAW: AlertRaw = { own: false, amount: '', unit: 'minute' };

/** One alert: a native select (the list is long, and a select is what a screen reader expects). With
 *  `custom`, «مخصص…» opens a number and a unit under it, checked there. */
export function AlertSelect({ label, value, options, onChange, custom = false, raw, onRaw }: AlertSelectProps) {
  const id = useId();
  const [held, setHeld] = useState<AlertRaw>(NO_RAW);
  const typed = raw ?? held;
  const { own, amount, unit } = typed;
  const keep = (next: Partial<AlertRaw>): void => {
    const merged = { ...typed, ...next };
    if (onRaw) onRaw(merged);
    else setHeld(merged);
  };
  const setOwn = (next: boolean): void => keep({ own: next });
  const known = value === '' || value === ALERT_INVALID || options.some((o) => o.value === value);
  const shown = custom && own ? ALERT_CUSTOM : value;

  const pick = (next: string): void => {
    if (next === ALERT_CUSTOM) {
      setOwn(true);
      onChange(customMinutes(amount, unit));
      return;
    }
    setOwn(false);
    onChange(next);
  };
  const retype = (nextAmount: string, nextUnit: AlertUnit): void => {
    keep({ amount: nextAmount, unit: nextUnit });
    onChange(customMinutes(nextAmount, nextUnit));
  };
  const invalid = own && value === ALERT_INVALID && amount.trim() !== '';

  return (
    <div class="field cal-alert">
      <label class="field-label" for={id}>
        {label}
      </label>
      <select class="field-input" id={id} value={shown} onChange={(event) => pick(event.currentTarget.value)}>
        {!known && !own && <option value={value}>{alertWords(Number(value))}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {custom && <option value={ALERT_CUSTOM}>{CUSTOM_WORDS.option}</option>}
      </select>
      {custom && own && (
        <div class="cal-alert-own">
          <Field
            label={`${CUSTOM_WORDS.amount} (${label})`}
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={amount}
            onInput={(next) => retype(next, unit)}
            error={invalid ? CUSTOM_WORDS.invalid : undefined}
            hint={invalid || value === ALERT_INVALID ? undefined : CUSTOM_WORDS.hint(value)}
          />
          <UnitSelect label={`${CUSTOM_WORDS.unit} (${label})`} value={unit} onChange={(next) => retype(amount, next)} />
        </div>
      )}
    </div>
  );
}

function UnitSelect({ label, value, onChange }: { label: string; value: AlertUnit; onChange(value: AlertUnit): void }) {
  const id = useId();
  return (
    <div class="field">
      <label class="field-label" for={id}>
        {label}
      </label>
      <select class="field-input" id={id} value={value} onChange={(event) => onChange(event.currentTarget.value as AlertUnit)}>
        {ALERT_UNITS.map((u) => (
          <option key={u.value} value={u.value}>
            {u.label}
          </option>
        ))}
      </select>
    </div>
  );
}
