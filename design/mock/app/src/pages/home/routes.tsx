/* Group «الرئيسية» (Phase 4 reference). */
import type { PageDef } from '@/router/types'
import Gallery from './Gallery'
import HomePage from './HomePage'

export const routes: PageDef[] = [
  {
    id: 'home', path: 'home', title: 'الرئيسية', group: 'home', nav: 'home', order: 1, component: HomePage,
    index: [
      { label: 'الرئيسية', to: 'home', note: 'تتبدّل بالوقت من شريط الأدوات: صباح، نهار، مساء' },
    ],
  },
  {
    id: 'gallery', path: 'gallery', title: 'ورقة العناصر', group: 'home', nav: null, order: 9, component: Gallery,
    index: [{ label: 'ورقة العناصر', to: 'gallery', note: 'كل مكوّن مشترك ببيانات وهمية (ليست من التطبيق)' }],
  },
]
