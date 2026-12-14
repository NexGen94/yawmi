import { useEffect, useRef } from 'preact/hooks';

import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { Field } from '../../ui/Field';
import { LIMITS } from './limits';

/** Three lines at most (`gratitude` allows three of 200 characters, see limits.ts). */
export const GRATITUDE_MAX = 3;

export interface GratitudeFieldsProps {
  /** One to three lines; empty ones are dropped when the journal is saved. */
  values: readonly string[];
  onChange(next: string[]): void;
}

/** The lines shown for saved or drafted gratitude: up to the last written one, and at least one line. */
export function gratitudeLines(values: readonly unknown[]): string[] {
  const lines = values.slice(0, GRATITUDE_MAX).map((v) => (typeof v === 'string' ? v : ''));
  let last = lines.length - 1;
  while (last > 0 && (lines[last] ?? '').trim() === '') last -= 1;
  return lines.length === 0 ? [''] : lines.slice(0, last + 1);
}

/** Gratitude in one to three short lines (V2-P5, 2أ): one line to start, «سطر آخر» adds the next with the
 *  focus in it, and a line after the first can be removed. The count says how many of three are open. */
export function GratitudeFields({ values, onChange }: GratitudeFieldsProps) {
  const lines = values.length === 0 ? [''] : values;
  const box = useRef<HTMLDivElement>(null);
  const focusAt = useRef<number | null>(null);
  const full = lines.length >= GRATITUDE_MAX;

  useEffect(() => {
    if (focusAt.current === null) return;
    const inputs = box.current?.querySelectorAll<HTMLInputElement>('input');
    inputs?.[Math.min(focusAt.current, inputs.length - 1)]?.focus();
    focusAt.current = null;
  }, [lines.length]);

  const add = (): void => {
    if (full) return;
    focusAt.current = lines.length;
    onChange([...lines, '']);
  };
  const remove = (i: number): void => {
    focusAt.current = Math.max(0, i - 1);
    onChange(lines.filter((_, j) => j !== i));
  };

  return (
    <div class="day-gratitude" ref={box}>
      <ol class="day-gratitude-list">
        {lines.map((line, i) => (
          <li key={i} class="day-gratitude-row">
            <Field
              label={`الامتنان ${fmt.num(i + 1)}`}
              value={line}
              maxLength={LIMITS.gratitude}
              onInput={(text) => onChange(lines.map((l, j) => (j === i ? text : l)))}
            />
            {i > 0 && (
              <Button class="day-gratitude-remove" aria-label={`حذف سطر الامتنان ${fmt.num(i + 1)}`} onClick={() => remove(i)}>
                حذف
              </Button>
            )}
          </li>
        ))}
      </ol>
      <div class="day-gratitude-foot">
        <Button disabled={full} onClick={add}>
          سطر آخر
        </Button>
        <span class="day-note" aria-live="polite">
          {full ? 'اكتمل الحد: ثلاثة أسطر' : `${fmt.num(lines.length)} من ${fmt.num(GRATITUDE_MAX)}`}
        </span>
      </div>
    </div>
  );
}
