// The enthusiasm of the morning (V2-P5, note 2أ): five points, one tap. The server keeps one short text in
// `enthusiasm` (≤ 200 characters, no new field): a chosen point is saved as its fixed word, read back here as
// its level. Any other text is the free line of before, and stays text (a gap in the line of «سجلي»).

export type Level = 1 | 2 | 3 | 4 | 5;

export const ENTHUSIASM: readonly { level: Level; word: string }[] = [
  { level: 1, word: 'منخفض جداً' },
  { level: 2, word: 'منخفض' },
  { level: 3, word: 'متوسط' },
  { level: 4, word: 'عالٍ' },
  { level: 5, word: 'عالٍ جداً' },
];

/** The word a level is saved as. */
export function wordOf(level: Level): string {
  return ENTHUSIASM[level - 1]?.word ?? '';
}

/** The level a saved text names, or null for any other text (or none). */
export function levelOf(text: unknown): Level | null {
  if (typeof text !== 'string') return null;
  const clean = text.trim();
  return ENTHUSIASM.find((e) => e.word === clean)?.level ?? null;
}
