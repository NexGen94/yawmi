/** A date or a time typed as text (R-handover B-2). The iPhone numeric keypad has digits only, so the
 *  separators go in as the digits come («20261208» shows «2026-12-08», «0830» shows «08:30»); a typed or
 *  pasted «-», «:», «/», «.» or space still works, and the Arabic-Indic digits stay as typed. */

export type TypedKind = 'date' | 'time';

const INDIC = '٠١٢٣٤٥٦٧٨٩';
const EASTERN = '۰۱۲۳۴۵۶۷۸۹';

/** Latin digits for whatever digits were typed (the Arabic-Indic and the Persian ones too). */
export function latin(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => String(INDIC.includes(d) ? INDIC.indexOf(d) : EASTERN.indexOf(d)));
}

/** The separator and the digits of each part. */
const MASKS: Record<TypedKind, { sep: string; widths: readonly number[] }> = {
  date: { sep: '-', widths: [4, 2, 2] },
  time: { sep: ':', widths: [2, 2] },
};

/** What a person may type or paste between the parts; anything else that is not a digit is dropped. */
const SEPARATOR = /[-:/.\s٫،]/;

/** The text as it shows: digits in their parts, joined by the field's separator. A separator goes in
 *  when the next digit comes, never at the end, so a backspace over it stays done. Nothing is guessed:
 *  «13» stays a month of 13, for the check to refuse. */
export function shape(kind: TypedKind, text: string): string {
  const { sep, widths } = MASKS[kind];
  const last = widths.length - 1;
  const parts: string[] = [''];
  for (const ch of text) {
    const g = parts.length - 1;
    const part = parts[g] as string;
    if (/\d/.test(latin(ch))) {
      if (part.length < (widths[g] as number)) parts[g] = part + ch;
      else if (g < last) parts.push(ch);
    } else if (SEPARATOR.test(ch) && part !== '' && g < last) {
      parts.push('');
    }
  }
  return parts.join(sep);
}

/** Where the caret goes in the shaped text: after what the text before it shapes to. */
export function caretAfter(kind: TypedKind, text: string, caret: number): number {
  return shape(kind, text.slice(0, caret)).length;
}

/** What a date or time field reports for the text typed: the value once the text is a real one («08:05»,
 *  «2026-12-08»), an empty string until then, as the browser's own control did. */
export function entered(kind: TypedKind, text: string): string {
  const typed = latin(text.trim());
  if (kind === 'time') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(typed);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '';
    return `${(m[1] as string).padStart(2, '0')}:${m[2]}`;
  }
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(typed);
  if (!m) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  const ok = date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
  return ok ? `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
}
