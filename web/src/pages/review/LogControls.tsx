import { useId } from 'preact/hooks';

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
  return (
    <div class="review-controls">
      <form
        class="review-search"
        role="search"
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
          <p id={`${id}-err`} class="field-error">
            يلزم نص واحد على الأقل للبحث
          </p>
        )}
      </form>
      <Chips
        label="تصفية بالمزاج"
        options={MOODS.map((n) => ({ value: String(n), label: fmt.num(n) }))}
        selected={moods.map(String)}
        onChange={(next) => onMoods(next.map(Number))}
      />
      <p class="review-hint">{`${fmt.num(1)} الأدنى · ${fmt.num(5)} الأعلى`}</p>
      {active && <Button onClick={onClear}>مسح التصفية</Button>}
    </div>
  );
}
