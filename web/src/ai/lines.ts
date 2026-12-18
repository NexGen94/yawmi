// What a screen shows in place of an AI reply (the line when none can be shown, and the server's two fixed lines),
// and the client check of a go-deeper reply (design section 10). Apart from ai/guard.ts, which the first load reads
// for the home page's insight, because only the lazy pages show them (the first-load budget,
// tests/first-load-split.test.ts).

import { type DeeperOut, QUESTION_MAX } from './guard';

/** What a screen says in place of a reply it cannot show. */
export const UNAVAILABLE_TEXT = 'تعذّر التحليل اليوم';

/** The two fixed lines the server gives for every kind of request (`yawmi.ai.service`). They are
 *  valid replies, shown as they are. */
export const OUT_OF_SCOPE_LINE = 'هذا خارج نطاق المتابعة اليومية، والمختص هو المرجع المناسب.';
export const NO_DATA_LINE = 'لا بيانات كافية.';
export const REFUSAL_LINES = { out_of_scope: OUT_OF_SCOPE_LINE, no_data: NO_DATA_LINE } as const;

/** An alternative question may hold 80 characters, and there are three at most (design 10). */
export const OPTION_MAX = 80;
export const OPTIONS_MAX = 3;

/** The same look at a go-deeper reply: a question and up to three alternatives within their limits. */
export function acceptDeeper(d: DeeperOut): DeeperOut | null {
  if (d.question !== null && (d.question.length > QUESTION_MAX || /[\r\n]/.test(d.question))) return null;
  if (d.options.length > OPTIONS_MAX) return null;
  if (d.options.some((o) => o.title.length > OPTION_MAX || /[\r\n]/.test(o.title))) return null;
  return d;
}
