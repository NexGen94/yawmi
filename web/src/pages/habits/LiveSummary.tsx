import type { ComponentChildren } from 'preact';

import type { HabitForm } from '../../habits/form';
import { needLines, spanLines } from '../../habits/summary';
import { Card } from '../../ui/Card';

export interface LiveSummaryProps {
  form: HabitForm;
  /** The title of the goal the habit serves, when known: never its raw code (V3-08). */
  goalTitle?: string | null;
  today: string;
  /** The save button and what stands beside it. */
  children?: ComponentChildren;
}

/** The habit as it will be saved, in sentences that follow the form: when it starts and ends, what it
 *  asks for each day, week or month. */
export function LiveSummary({ form, today, children, goalTitle = null }: LiveSummaryProps) {
  return (
    <Card title="ملخص العادة" class="editor-summary">
      <ul class="summary-lines">
        {form.outcome && <li>{goalTitle ? `يخدم «${goalTitle}»` : 'يخدم هدفاً في الخطة'}</li>}
        {[...spanLines(form, today), ...needLines(form)].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {children}
    </Card>
  );
}
