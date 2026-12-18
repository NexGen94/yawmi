import { PATTERN_CODES, PATTERN_COPY, PATTERNS, type PatternCode } from '../../breath/patterns';
import { cycle, hourLocal, suggestPattern } from '../../breath/timing';
import { fmt } from '../../lib/format';
import type { TargetedKeyboardEvent } from 'preact';
import { useId } from 'preact/hooks';

import { rowStep } from '../../ui/direction';

export interface PatternPickerProps {
  pattern: PatternCode;
  /** The rate the line under the choice is computed at. */
  rate: number;
  onChange(pattern: PatternCode): void;
}

const seconds = (n: number): string => `${fmt.num(Math.round(n * 10) / 10)} ث`;

/** «متى: …» into its label and its text: the label is drawn stronger. */
function CopyLine({ line }: { line: string }) {
  const cut = line.indexOf(': ') + 1;
  return (
    <p class="breath-copy-line">
      <span class="breath-copy-label">{line.slice(0, cut)}</span>
      {line.slice(cut)}
    </p>
  );
}

/** The chosen style in the hero (plan 3.10): its name, when it fits and what it may help with, and how long the inhale
 *  and the exhale are at the rate that is set (no style has a hold phase). The choice itself is the grid below. */
export function PatternPicker({ pattern, rate }: Omit<PatternPickerProps, 'onChange'>) {
  const [inhale, exhale] = cycle(pattern, rate);
  return (
    <div class="pattern-picker">
      <p class="breath-style-name">{PATTERNS[pattern].label}</p>
      <div class="breath-copy">
        {PATTERN_COPY[pattern].map((line) => (
          <CopyLine key={line} line={line} />
        ))}
      </div>
      <p class="breath-note num">{`شهيق ${seconds(inhale?.seconds ?? 0)} · زفير ${seconds(exhale?.seconds ?? 0)}`}</p>
    </div>
  );
}

/** «الأساليب» (plan 3.10): the six styles as cards to compare, at the foot of the page, full width. A radio group with
 *  one Tab stop; the arrow keys move and choose in the visual direction, Home and End go to the ends. Each card is
 *  named by its style and described by its «متى:» and «قد يساعد على:». */
export function StyleGrid({ pattern, onChange }: Omit<PatternPickerProps, 'rate'>) {
  const id = useId();
  // the style the hour asks for (the same rule as the first choice), named on its card
  const suggested = suggestPattern(hourLocal(Date.now()));
  const onKeyDown = (event: TargetedKeyboardEvent<HTMLButtonElement>, index: number): void => {
    const n = PATTERN_CODES.length;
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = n - 1;
    else {
      const step = rowStep(event.key, event.currentTarget);
      if (step === 0) return;
      next = (index + step + n) % n;
    }
    event.preventDefault();
    const code = PATTERN_CODES[next];
    if (code === undefined) return;
    onChange(code);
    event.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <section class="card style-section" aria-labelledby={`${id}-h`}>
      <h2 class="card-title" id={`${id}-h`}>
        الأساليب
      </h2>
      <div class="style-grid" role="radiogroup" aria-label="الأسلوب">
        {PATTERN_CODES.map((code, i) => {
          const style = PATTERNS[code];
          const [when, helps] = PATTERN_COPY[code];
          // The card is the pointer's target; the radio inside it is the keyboard's and the screen reader's, named by
          // the style alone and described by its two lines.
          return (
            <div key={code} class="style-card" data-checked={code === pattern ? 'true' : 'false'} onClick={() => onChange(code)}>
              <span class="style-card-head">
                <button
                  type="button"
                  role="radio"
                  class="style-card-radio"
                  aria-checked={code === pattern ? 'true' : 'false'}
                  aria-describedby={`${code === suggested ? `${id}-tag ` : ''}${id}-${code}-rate ${id}-${code}-when ${id}-${code}-helps`}
                  tabIndex={code === pattern ? 0 : -1}
                  onClick={(event) => {
                    event.stopPropagation();
                    onChange(code);
                  }}
                  onKeyDown={(event) => onKeyDown(event, i)}
                >
                  {style.label}
                </button>
                {code === suggested && (
                  <span class="style-card-tag" id={`${id}-tag`}>
                    مقترح لهذه الساعة
                  </span>
                )}
                <span class="style-card-rate num" id={`${id}-${code}-rate`}>
                  {`${fmt.num(style.inhale)}:${fmt.num(style.exhale)} · ${fmt.num(style.rate)} نفَس/د`}
                </span>
              </span>
              <span class="style-card-line" id={`${id}-${code}-when`}>
                {when}
              </span>
              <span class="style-card-line" id={`${id}-${code}-helps`}>
                {helps}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
