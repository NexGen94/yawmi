/* Group «اليوم» (Phase 5 owns this folder). Pages: اليوم (الصباح، المساء، الإغلاق وملخصه، «في مثل هذا اليوم»)،
   الإقران، وغير موجود. Replace the placeholders; keep the ids and paths unless the contract says otherwise. */
import type { PageDef } from '@/router/types'
import { Placeholder } from '@/shell'

export const routes: PageDef[] = [
  { id: 'day', path: 'day', title: 'اليوم', group: 'day', nav: 'day', order: 1, component: () => <Placeholder title="اليوم" group="اليوم" note="#day يفتح الصباح أو المساء بحسب الوقت." /> },
  { id: 'day/morning', path: 'day/morning', title: 'يومية الصباح', group: 'day', nav: 'day', order: 2, component: () => <Placeholder title="يومية الصباح" group="اليوم" /> },
  { id: 'day/evening', path: 'day/evening', title: 'يومية المساء', group: 'day', nav: 'day', order: 3, component: () => <Placeholder title="يومية المساء" group="اليوم" /> },
  { id: 'pair', path: 'pair', title: 'إقران هذا الجهاز', group: 'day', nav: null, chrome: 'bare', order: 9, component: () => <Placeholder title="إقران هذا الجهاز" group="اليوم" /> },
]
