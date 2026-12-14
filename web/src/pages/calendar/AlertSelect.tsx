import { useId } from 'preact/hooks';

import { alertWords } from './alerts';

/** One alert: a native select (the list is long, and a select is what a screen reader expects). */
export function AlertSelect({ label, value, options, onChange }: { label: string; value: string; options: readonly { value: string; label: string }[]; onChange(value: string): void }) {
  const id = useId();
  const known = value === '' || options.some((o) => o.value === value);
  return (
    <div class="field">
      <label class="field-label" for={id}>
        {label}
      </label>
      <select class="field-input" id={id} value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {!known && <option value={value}>{alertWords(Number(value))}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
