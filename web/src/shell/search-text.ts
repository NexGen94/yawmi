// How the search reads a title and what the person typed (D-172): without the vowel marks and the tatweel, one
// letter for the forms of alef, ya and ta marbuta people write interchangeably, Arabic-Indic digits as Latin ones,
// and case ignored. The same reading on both sides, so «اقرا» finds «اقرأ».

const MARKS = /[\u064B-\u065F\u0670\u0640]/g;
const ALEF = /[\u0622\u0623\u0625\u0671]/g;
const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06F0-\u06F9]/g;

export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(MARKS, '')
    .replace(ALEF, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    .trim();
}

/** Whether the title holds what was typed; nothing typed matches nothing. */
export function matches(title: string, query: string): boolean {
  const wanted = normalize(query);
  return wanted !== '' && normalize(title).includes(wanted);
}

/** The title cut into the text before, the match and the text after (as typed, not normalised), or null when it
 *  does not hold the query. The cut is found on the normalised text, so it stays correct only where
 *  normalisation keeps each letter one-to-one: a title that changes length (NFKC ligatures) is shown whole. */
export function split(title: string, query: string): [string, string, string] | null {
  const wanted = normalize(query);
  if (wanted === '') return null;
  const flat = normalize(title);
  const at = flat.indexOf(wanted);
  if (at < 0) return null;
  if (flat.length !== title.length) return [title, '', ''];
  return [title.slice(0, at), title.slice(at, at + wanted.length), title.slice(at + wanted.length)];
}
