// Which goals are still on. A goal's status is the person's own free text, so «over» is read from whole words
// (V3-07: shared by «رسالتي ورؤيتي» and the «الجارية» filter of the goals page).

import type { CardFull, GoalOutcome } from './types';

/** The words with which the person says a top goal is over (the status is their own text). Whole words:
 *  «مؤجل» (postponed) is not among them, as a postponed goal still serves the vision. */
const ENDED_WORDS = new Set([
  'مكتمل', 'مكتملة', 'منجز', 'منجزة', 'منتهي', 'منتهية', 'مغلق', 'مغلقة', 'ملغي', 'ملغاة', 'ملغى', 'متوقف', 'متوقفة', 'مؤرشف', 'مؤرشفة',
]);
/** A word before an ending word that turns it round: «غير مكتمل», «ليس مكتملاً», «لم يكتمل». */
const NEGATORS = new Set(['غير', 'ليس', 'ليست', 'لم', 'لا', 'بدون', 'دون']);

// Words are runs of letters and digits (and the marks that sit on letters): anything else, a space, a
// punctuation mark or a symbol a person typed after the word (a tick, a dash), separates them.
const wordsOf = (status: string): string[] => status.split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w !== '');
const bare = (word: string): string => word.replace(/^ال/u, '');

/** Whether a status says the goal is over: an ending word as a whole word, and not just after a negator. */
export function isEnded(status: string): boolean {
  const words = wordsOf(status);
  return words.some((word, i) => ENDED_WORDS.has(bare(word)) && !NEGATORS.has(words[i - 1] ?? ''));
}

/** The top goals that are on: each outcome once, in the order of the plan. */
export function activeOutcomes(outcomes: readonly GoalOutcome[]): GoalOutcome[] {
  const seen = new Set<string>();
  return outcomes.filter((o) => {
    if (seen.has(o.code) || isEnded(o.status)) return false;
    seen.add(o.code);
    return true;
  });
}

/** The cards that are on: a card whose status says it is over is left out. */
export function activeCards(cards: readonly CardFull[]): CardFull[] {
  return cards.filter((c) => !isEnded(c.status ?? ''));
}
