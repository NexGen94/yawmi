// The client check of an AI reply (design section 10): the server already holds a reply to these
// limits, so this is the second look. A reply that breaks one is not shown; the screen says
// «تعذّر التحليل اليوم» and the day is not blocked by it.

import type { components } from '../api/schema';

export type GroundedInsight = components['schemas']['GroundedInsight'];
export type DeeperOut = components['schemas']['DeeperOut'];

/** A line, and a question, may hold 200 characters; an alternative question 80 (design 10). */
export const LINE_MAX = 200;
export const QUESTION_MAX = 200;

export interface AcceptOptions {
  /** The reply is a stored row: one saved before task 18 may name sources without their cards, and
   *  then its words still show (the card is simply not drawn). A fresh reply always has its cards. */
  cardsOptional?: boolean;
}

const oneLine = (text: string): boolean => text.length <= LINE_MAX && !/[\r\n]/.test(text);

/** `r` itself when it may be shown, else null: more than `maxLines` lines, a line or a question
 *  over its limit or with a new line in it, or (unless `cardsOptional`) a cited source without its card. */
export function acceptInsight<T extends GroundedInsight>(r: T, maxLines: 1 | 2, options: AcceptOptions = {}): T | null {
  if (r.lines.length > maxLines || !r.lines.every(oneLine)) return null;
  if (r.question !== null && r.question !== undefined && (r.question.length > QUESTION_MAX || /[\r\n]/.test(r.question))) return null;
  if (!options.cardsOptional) {
    const known = new Set((r.cards ?? []).map((c) => c.source_id));
    const cited = [...r.source_ids, ...r.priorities.map((p) => p.source_id)];
    if (cited.some((id) => !known.has(id))) return null;
  }
  return r;
}
