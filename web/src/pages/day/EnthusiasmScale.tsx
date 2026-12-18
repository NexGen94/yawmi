import { useId } from 'preact/hooks';

import { fmt } from '../../lib/format';
import { Button } from '../../ui/Button';
import { ENTHUSIASM, type Level, wordOf } from './enthusiasm';

export interface EnthusiasmScaleProps {
  value: Level | null;
  onChange(next: Level | null): void;
  /** The id of the heading that names the group. */
  labelledBy: string;
}

const clamp = (n: number): Level => Math.max(1, Math.min(5, n)) as Level;

/** Five points in one tap (V2-P5, 2أ): a radio group, one tab stop. The level rises toward the inline end,
 *  the left in this page, so ArrowLeft and ArrowDown go to the next, ArrowRight and ArrowUp to the one
 *  before (no Home and no End, D-183). Nothing is chosen until a tap, and «مسح الاختيار» takes it back (a radio
 *  cannot be unticked). The line under it says the choice in words. */
export function EnthusiasmScale({ value, onChange, labelledBy }: EnthusiasmScaleProps) {
  const name = useId();
  const go = (next: Level): void => {
    onChange(next);
    requestAnimationFrame(() => document.getElementById(`${name}-${next}`)?.focus());
  };
  const move = (step: number): void => go(value === null ? (step > 0 ? 1 : 5) : clamp(value + step));
  const keys: Record<string, () => void> = {
    ArrowLeft: () => move(1),
    ArrowDown: () => move(1),
    ArrowRight: () => move(-1),
    ArrowUp: () => move(-1),
    // no Home and no End: a choice group answers the arrows only (D-171, D-183)
  };
  const said = value === null ? 'لم يُحدَّد، ولن يُسجَّل' : `${wordOf(value)}، ${fmt.num(value)} من ${fmt.num(5)}`;
  return (
    <div class="day-scale">
      <div class="day-scale-row" role="radiogroup" aria-labelledby={labelledBy}>
        {ENTHUSIASM.map((o) => {
          const on = value === o.level;
          return (
            <button
              key={o.level}
              id={`${name}-${o.level}`}
              type="button"
              role="radio"
              aria-checked={on ? 'true' : 'false'}
              tabIndex={on || (value === null && o.level === 1) ? 0 : -1}
              class={on ? 'day-level is-on' : 'day-level'}
              onClick={() => onChange(o.level)}
              onKeyDown={(e) => {
                const act = keys[e.key];
                if (!act) return;
                e.preventDefault();
                act();
              }}
            >
              <span class="day-level-n" aria-hidden="true">
                {fmt.num(o.level)}
              </span>
              <span class="day-level-word">{o.word}</span>
            </button>
          );
        })}
      </div>
      <div class="day-scale-foot">
        <p class="day-note" role="status">{`الحماس: ${said}`}</p>
        {value !== null && <Button onClick={() => onChange(null)}>مسح الاختيار</Button>}
      </div>
    </div>
  );
}
