import { useId } from 'preact/hooks';

import { Icon } from '../../ui/Icon';
import { face1, face2, face3, face4, face5 } from '../../ui/page-icons';

export interface MoodScaleProps {
  /** 1 to 5, or null before a choice. */
  value: number | null;
  onChange(score: number): void;
}

/** The five steps of the mood, each a line face and its word (plan 3.2, V3-05). The score on the wire stays
 *  1 to 5. The top step is «رائع» (D-177): a label the person picks for their own day, not praise from the app;
 *  the copy rule spares it in this file only (tests/copy/words.ts, NOT_JUDGEMENT). */
export const MOOD_FACES = [
  { score: 1, word: 'صعب', icon: face1 },
  { score: 2, word: 'منخفض', icon: face2 },
  { score: 3, word: 'متوسط', icon: face3 },
  { score: 4, word: 'جيد', icon: face4 },
  { score: 5, word: 'رائع', icon: face5 },
] as const;

/** The word of a score, for the summary of a closed day. */
export const moodWord = (score: number): string => MOOD_FACES.find((f) => f.score === score)?.word ?? '';

/** One to five, wrapping at the ends: past «رائع» is «صعب» and before «صعب» is «رائع» (a radio group's arrows). */
const wrap = (n: number): number => ((((n - 1) % 5) + 5) % 5) + 1;

/** Five faces in one tap: a radio group, one tab stop. The score rises toward the inline end (the left in
 *  this page), so ArrowLeft and ArrowDown go to the next face, ArrowRight and ArrowUp to the one before, wrapping
 *  at the ends (no Home and no End, D-183). The face is a line drawing in the text colour; the word names it. */
export function MoodScale({ value, onChange }: MoodScaleProps) {
  const name = useId();
  const go = (next: number): void => {
    onChange(next);
    requestAnimationFrame(() => document.getElementById(`${name}-${next}`)?.focus());
  };
  const move = (step: number): void => go(value === null ? (step > 0 ? 1 : 5) : wrap(value + step));
  const keys: Record<string, () => void> = {
    ArrowLeft: () => move(1),
    ArrowDown: () => move(1),
    ArrowRight: () => move(-1),
    ArrowUp: () => move(-1),
    // no Home and no End: a choice group answers the arrows only (D-171, D-183)
  };
  return (
    <div class="mood-faces" role="radiogroup" aria-label="المزاج">
      {MOOD_FACES.map((f) => {
        const on = value === f.score;
        return (
          <button
            key={f.score}
            id={`${name}-${f.score}`}
            type="button"
            role="radio"
            aria-checked={on ? 'true' : 'false'}
            tabIndex={on || (value === null && f.score === 1) ? 0 : -1}
            class={on ? 'mood-face is-on' : 'mood-face'}
            onClick={() => onChange(f.score)}
            onKeyDown={(e) => {
              const act = keys[e.key];
              if (!act) return;
              e.preventDefault();
              act();
            }}
          >
            <Icon icon={f.icon} size={24} />
            <span class="mood-face-word">{f.word}</span>
          </button>
        );
      })}
    </div>
  );
}
