import { fmt } from '../lib/format';

// «قوة العادة» in words (W8 م1, D-106): a growing scale, never a verdict. The strength is a moving
// average that moves a little with one missed day, so the words say where the habit is, not how the
// person did. No «ضعيفة», no red: the lowest tier is «تتشكّل». Shared by the home page now and by the
// habits pages (W10).
//
// Buckets on the percent = round(s × 100):
//   85 and up  ثابتة · 70 to 84  قوية · 50 to 69  تتقوّى · 1 to 49  تتشكّل · 0  جديدة

export interface StrengthParts {
  /** The words before the number: «ثابتة بنسبة»; or the whole line when there is no number. */
  readonly lead: string;
  /** The percentage in the person's digits («85%»), or null for a habit with nothing yet. */
  readonly percent: string | null;
}

/** The words of a strength in [0, 1], split so a screen can isolate the percentage left to right (after
 *  Arabic words a number takes the Arabic-number class and its sign lands on the wrong side). */
export function strengthParts(s: number): StrengthParts {
  const ratio = Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0;
  const n = Math.round(ratio * 100);
  const percent = fmt.pct(n / 100);
  if (n >= 85) return { lead: 'ثابتة بنسبة', percent };
  if (n >= 70) return { lead: 'قوية بنسبة', percent };
  if (n >= 50) return { lead: 'تتقوّى بنسبة', percent };
  if (n >= 1) return { lead: 'تتشكّل بنسبة', percent };
  return { lead: 'جديدة: تتكوّن مع الأيام', percent: null };
}

/** The same words as one string: «ثابتة بنسبة 85%». */
export function strengthWords(s: number): string {
  const { lead, percent } = strengthParts(s);
  return percent === null ? lead : `${lead} ${percent}`;
}
