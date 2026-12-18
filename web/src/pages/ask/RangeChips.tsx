import { useId } from 'preact/hooks';

import type { components } from '../../api/schema';
import { fmt } from '../../lib/format';
import { Segmented } from '../../ui/Segmented';

export type AskRange = components['schemas']['AskRequest']['range'];

export interface RangeChipsProps {
  value: AskRange;
  onChange(range: AskRange): void;
  disabled?: boolean;
  /** A short window: one select on the field's row instead of a row of chips (the composer must fit). */
  compact?: boolean;
}

/** The range of data the answer reads (feature 22, V3-10A): the last 7 days, the last 30, or the whole cycle. */
export function RangeChips({ value, onChange, disabled, compact = false }: RangeChipsProps) {
  const id = useId();
  const options: { value: AskRange; label: string }[] = [
    { value: '7d', label: `آخر ${fmt.count(7, 'day')}` },
    { value: '30d', label: `آخر ${fmt.count(30, 'day')}` },
    { value: 'cycle', label: 'الدورة كلها' },
  ];
  if (compact) {
    return (
      <>
        <label class="visually-hidden" for={id}>
          نطاق البيانات
        </label>
        <select
          id={id}
          class="field-input ask-range-select"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange((event.currentTarget as HTMLSelectElement).value as AskRange)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </>
    );
  }
  return <Segmented label="نطاق البيانات" options={options} value={value} onChange={onChange} disabled={disabled} />;
}
