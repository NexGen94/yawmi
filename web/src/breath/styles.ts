// The six paced-breathing styles (design 9.5, controller ruling 5); their copy and limits are in
// breath/patterns.ts, which re-exports these.
// Every style is an inhale and an exhale only: no hold phase anywhere. The rate of a style is 5 to
// 6.5 breaths a minute, one of four values. Widening any of this needs a safety review, not an edit
// of a constant; the server refuses a value past these limits too (422 `breath_limit`).

export const PATTERNS = {
  calm: { label: 'تهدئة', inhale: 2, exhale: 3, rate: 6 },
  focus: { label: 'تركيز', inhale: 1, exhale: 1, rate: 6 },
  sleep: { label: 'تهيئة للنوم', inhale: 1, exhale: 2, rate: 5 },
  energize: { label: 'تنشيط الصباح', inhale: 1, exhale: 1, rate: 6.5 },
  unwind: { label: 'بعد العمل', inhale: 2, exhale: 3, rate: 5.5 },
  prepare: { label: 'قبل موقف مهم', inhale: 1, exhale: 2, rate: 6 },
} as const;

export type PatternCode = keyof typeof PATTERNS;

export function isPatternCode(value: unknown): value is PatternCode {
  return typeof value === 'string' && Object.hasOwn(PATTERNS, value);
}

/** The six styles only: the two tests and any code another device wrote are not among them. */
export function isNamedStyle(pattern: string): pattern is PatternCode {
  return isPatternCode(pattern);
}
