// The domain cards of the goals page and the home page (W1, D-102). A person names their own
// areas of life, so there is no fixed list of domains and no title built in: each big goal the user
// has is one card, with the name the user gave it. Nothing here knows a goal's code.

export interface DomainSource {
  code: string;
  title: string;
  completion: number | null;
}

export interface DomainCardData {
  /** The goal's code: unique among the cards. */
  key: string;
  /** The user's own name for the goal (its code when the title is blank). */
  title: string;
  /** 0 to 1, or `null` when there is nothing to measure yet. */
  completion: number | null;
}

/** One card per big goal, in the order the server sent them; a second goal with the same code is dropped. */
export function buildDomainCards(outcomes: readonly DomainSource[]): DomainCardData[] {
  const seen = new Set<string>();
  const cards: DomainCardData[] = [];
  for (const o of outcomes) {
    if (seen.has(o.code)) continue;
    seen.add(o.code);
    const title = o.title.trim();
    cards.push({
      key: o.code,
      title: title === '' ? o.code : title,
      completion: o.completion !== null && Number.isFinite(o.completion) ? o.completion : null,
    });
  }
  return cards;
}
