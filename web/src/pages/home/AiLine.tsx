import { useId, useState } from 'preact/hooks';

import { Button } from '../../ui/Button';

export interface AiLineProps {
  /** The sentence. */
  text: string;
  /** A plain line from the day's numbers (no AI): no «لماذا هذا؟», its «how» is always shown. */
  plain?: boolean;
  /** Where the line came from, in words: «من أي بيانات: …» (an estimate) or «كيف حُسب: …» (plain). */
  from: string;
  onHide(): void;
}

/** One line of the AI on the home page, transparent (D-106, m12): «لماذا هذا؟» opens where it came from
 *  (the sources the reply carries, nothing invented), «إخفاء» takes it away with one tap (the page then
 *  offers «تراجع»). A plain line from today's numbers says how it was computed and never says «تقدير». */
export function AiLine({ text, plain = false, from, onHide }: AiLineProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div class={plain ? 'ai-line ai-plain' : 'ai-line'}>
      <p class="ai-t">{text}</p>
      <div class="ai-row">
        {!plain && (
          <button type="button" class="ai-why" aria-expanded={open ? 'true' : 'false'} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)}>
            لماذا هذا؟
          </button>
        )}
        <Button class="ai-x" aria-label="إخفاء هذا السطر" onClick={onHide}>
          <span>إخفاء</span>
          <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false" class="ai-x-icon">
            <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" />
          </svg>
        </Button>
      </div>
      {(plain || open) && (
        <p id={panelId} class="ai-from">
          {from}
        </p>
      )}
    </div>
  );
}
