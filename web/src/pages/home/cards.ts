// The words the home board uses for its cards, and where each one takes the person. One place, so the
// customize sheet and the cards themselves cannot name a card two ways.

import { isCore, type HomeCardId } from '../../home/layout';

/** The name of each card: its region on the page and its row in the sheet. */
export const CARD_TITLE: Record<HomeCardId, string> = {
  indicators: 'المؤشرات',
  tasks: 'مهام اليوم',
  habits: 'العادات المستحقة',
  late: 'قيد الاستحقاق',
  mission: 'رسالتي ورؤيتي',
  quick: 'وصول سريع',
  entries: 'إدخالات اليوم',
  domains: 'المجالات',
  summary: 'ملخص اليوم',
};

/** The line under a card's name in the sheet: what it is for, or why it cannot be hidden. */
export function cardNote(id: HomeCardId, shown: boolean): string {
  if (isCore(id)) return 'أساسية، ولا يمكن إخفاؤها';
  return shown ? 'ظاهرة' : 'مخفية';
}
