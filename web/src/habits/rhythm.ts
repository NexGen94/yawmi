// «How often» in words: one place for the Arabic count of times, so the editor, the library and the summary
// say it the same way (1 «مرة واحدة», 2 «مرتان», 3 to 10 plural, 11 and more singular).

import { fmt } from '../lib/format';

const PLURAL = new Intl.PluralRules('ar');

/** «مرة واحدة»، «مرتان»، «3 مرات»، «11 مرة». */
export function timesWord(n: number): string {
  switch (PLURAL.select(n)) {
    case 'one':
      return 'مرة واحدة';
    case 'two':
      return 'مرتان';
    case 'few':
      return `${fmt.num(n)} مرات`;
    default:
      return `${fmt.num(n)} مرة`;
  }
}

/** «مرة واحدة في الأسبوع»، «3 مرات في الأسبوع». */
export const timesPerWeek = (n: number): string => `${timesWord(n)} في الأسبوع`;
