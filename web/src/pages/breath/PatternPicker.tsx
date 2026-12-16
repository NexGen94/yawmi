import { PATTERN_CODES, PATTERN_COPY, PATTERNS, type PatternCode } from '../../breath/patterns';
import { cycle } from '../../breath/timing';
import { fmt } from '../../lib/format';
import { Segmented } from '../../ui/Segmented';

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

/** The six styles, one at a time. Under the choice: when it fits and what it may help with (the
 *  chosen style only), and how long the inhale and the exhale are at the rate that is set (no style
 *  has a hold phase). */
export function PatternPicker({ pattern, rate, onChange }: PatternPickerProps) {
  const [inhale, exhale] = cycle(pattern, rate);
  return (
    <div class="pattern-picker">
      <Segmented
        label="الأسلوب"
        options={PATTERN_CODES.map((code) => ({ value: code, label: PATTERNS[code].label }))}
        value={pattern}
        onChange={onChange}
      />
      <div class="breath-copy">
        {PATTERN_COPY[pattern].map((line) => (
          <CopyLine key={line} line={line} />
        ))}
      </div>
      <p class="breath-note num">{`شهيق ${seconds(inhale?.seconds ?? 0)} · زفير ${seconds(exhale?.seconds ?? 0)}`}</p>
    </div>
  );
}
