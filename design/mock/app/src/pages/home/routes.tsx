/* Group «الرئيسية» (Phase 4 reference). */
import type { PageDef } from '@/router/types'
import DesignSystem from './DesignSystem'
import Gallery from './Gallery'
import HomePage from './HomePage'

export const routes: PageDef[] = [
  {
    id: 'home', path: 'home', title: 'الرئيسية', group: 'home', nav: 'home', order: 1, component: HomePage,
    index: [
      { label: 'الرئيسية', to: 'home', note: 'تتبدّل بالوقت من شريط الأدوات: صباح، نهار، مساء' },
      { label: 'الرئيسية · الصباح', to: 'home?time=morning', note: 'المتأخر سطر واحد يُفتح في مكانه فوق المجموعة الحالية (390)، وست عادات في أول شاشة' },
      { label: 'الرئيسية · النهار', to: 'home?time=day', note: '«أهدافي الجارية»: 3 صفوف في 390 و768، و4 في 1440' },
      { label: 'الرئيسية · المساء', to: 'home?time=evening', note: 'الخطوة التالية «إغلاق اليوم»' },
      { label: 'الرئيسية · سطرا الذكاء في ملخص اليوم', to: 'home?ai=morning', note: 'بعد الموافقة، و«موضع ملخص اليوم» = في الصباح: «تقدير» ومصدرهما' },
    ],
  },
  {
    id: 'gallery', path: 'gallery', title: 'ورقة العناصر', group: 'home', nav: null, order: 9, component: Gallery,
    index: [{ label: 'ورقة العناصر', to: 'gallery', note: 'كل مكوّن مشترك ببيانات وهمية (ليست من التطبيق)' }],
  },
  {
    id: 'design-system', path: 'design-system', title: 'نظام التصميم', group: 'home', nav: null, order: 10, component: DesignSystem,
    index: [
      { label: 'نظام التصميم', to: 'design-system', note: 'الرموز والطبقات الزجاجية الثلاث والبطاقات والأزرار، والوضع والزجاج يتبدّلان من الصفحة نفسها' },
    ],
  },
]
