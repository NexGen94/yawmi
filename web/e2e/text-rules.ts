// What no screen of the app says, as one rule each, shared by the unit guards (tests/no-hijri.test.tsx,
// tests/no-raw-colour-or-emoji.test.ts: the source) and the end-to-end matrix (e2e/probes.ts: the page as
// drawn, which a static scan cannot see). V3-11: moved here from the two unit tests, unchanged.

/** D-159: the Hijri marker and the Umm al-Qura month names, each as a whole word (not inside another word). */
export const HIJRI = /هـ|(?<!\p{L})(?:محرم|ربيع الأول|ربيع الآخر|جمادى الأولى|جمادى الآخرة|رجب|شعبان|رمضان|شوال|ذو القعدة|ذو الحجة)(?!\p{L})/u;

// A colour emoji or a pictograph used as an icon: Unicode's Extended_Pictographic and Emoji_Presentation
// (the speech balloons, the bell, the calendar, the clocks, the arrows that are drawn as emoji), the whole
// Miscellaneous Symbols and Dingbats blocks (the check marks, the cross), the variation selector that asks for
// the emoji form, and the keycap. Plain text arrows (U+2190 to U+2193), the geometric bullets and the
// copyright, registered and trade mark signs are text, and are not matched.
export const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|[☀-➿]|️|⃣/gu;

/** The colour emoji and pictographs of `text` (D-171 #12), the copyright, registered and trade mark signs left out. */
export function pictographs(text: string): string[] {
  return [...text.replace(/[©®™]/g, '').matchAll(EMOJI)].map((m) => m[0]);
}
