import { useId, useRef } from 'preact/hooks';

import { fmt } from '../../lib/format';
import { MAX_QUERY, MOODS } from '../../review/log';
import { Button } from '../../ui/Button';
import { Chips } from '../../ui/Chips';

export interface LogControlsProps {
  /** The text in the search field, not yet sent. */
  draft: string;
  onDraft(text: string): void;
  /** The search was submitted empty after trimming: nothing was sent. */
  emptyError: boolean;
  onSearch(): void;
  moods: readonly number[];
  onMoods(next: number[]): void;
  /** A search or a mood is in force. */
  active: boolean;
  onClear(): void;
}

/** The search and the mood filter of the log (H-13 §3). The search is sent on submit, trimmed; the
 *  moods apply as they are chosen; the two are «and». */
export function LogControls(props: LogControlsProps) {
  const { draft, onDraft, emptyError, onSearch, moods, onMoods, active, onClear } = props;
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  return (
    <div class="review-controls">
      <form
        class="review-search"
        role="search"
        // a name of its own: the header's search is a landmark of the same role on the same page (axe landmark-unique)
        aria-label="بحث اليوميات"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch();
        }}
      >
        <label class="field-label" for={`${id}-q`}>
          بحث في اليوميات
        </label>
        <div class="review-search-row">
          <input
            ref={field}
            id={`${id}-q`}
            type="search"
            class="field-input"
            value={draft}
            maxLength={MAX_QUERY}
            autoComplete="off"
            aria-invalid={emptyError ? 'true' : undefined}
            aria-describedby={emptyError ? `${id}-err` : undefined}
            onInput={(event) => onDraft(event.currentTarget.value)}
          />
          <Button type="submit">بحث</Button>
        </div>
        {emptyError && (
          // an alert: it appears after Enter, and a screen reader is told why nothing happened
          <p id={`${id}-err`} class="field-error" role="alert">
            البحث يحتاج حرفاً واحداً على الأقل
          </p>
        )}
      </form>
      <div class="review-mood-filter">
        {/* the name of the group, written for a sighted reader: the group already carries it for the others */}
        <span class="field-label" aria-hidden="true">
          تصفية بالمزاج
        </span>
        <Chips
          label="تصفية بالمزاج"
          describedBy={`${id}-scale`}
          options={MOODS.map((n) => ({ value: String(n), label: fmt.num(n) }))}
          selected={moods.map(String)}
          onChange={(next) => onMoods(next.map(Number))}
        />
        <p id={`${id}-scale`} class="review-hint">{`${fmt.num(1)} الأدنى · ${fmt.num(5)} الأعلى`}</p>
      </div>
      {active && (
        <Button
          onClick={() => {
            onClear();
            // the button goes with the filter: the focus must not fall to the page
            field.current?.focus();
          }}
        >
          مسح التصفية
        </Button>
      )}
    </div>
  );
}
