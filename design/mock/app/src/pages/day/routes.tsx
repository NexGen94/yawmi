/* Group «اليوم»: اليوم (الصباح، المساء، الإغلاق وملخصه، «في مثل هذا اليوم»)، الإقران، وغير موجودة.
   #day opens the side the hour asks for (before 15:00 the morning). Sub-states live in the query
   (step, closed, draft, ai, consent) so the screen index can open each one. */
import type { PageDef } from '@/router/types'
import { DayAuto, DayEvening, DayMorning } from './DayPage'
import NotFoundPage from './NotFoundPage'
import PairPage from './PairPage'

export const routes: PageDef[] = [
  {
    id: 'day', path: 'day', title: 'اليوم', group: 'day', nav: 'day', order: 1, component: DayAuto,
    index: [{ label: 'اليوم', to: 'day', note: 'يفتح الصباح قبل 3:00 مساءً والمساء بعدها (يتبدّل بوقت اليوم في شريط الأدوات)' }],
  },
  {
    id: 'day/morning', path: 'day/morning', title: 'يومية الصباح', group: 'day', nav: 'day', order: 2, component: DayMorning,
    index: [
      { label: 'الصباح · الأولويات والوقت', to: 'day/morning', note: 'وقت «صباح» لنموذج فارغ، و«نهار» لصباح محفوظ' },
      { label: 'الصباح · الحماس والامتنان', to: 'day/morning?step=2' },
      { label: 'الصباح · اليومية', to: 'day/morning?step=3' },
      { label: 'الصباح · ملخص الذكاء صباحاً', to: 'day/morning?ai=morning', note: 'حين يكون موعد الملخص في الإعدادات صباحاً' },
      { label: 'الصباح · الموافقة قبل الاقتراح', to: 'day/morning?consent=0', note: '«اقتراح أولويات» قبل الموافقة على الذكاء' },
      { label: 'الصباح · نص يوم أمس', to: 'day/morning?draft=yesterday' },
    ],
  },
  {
    id: 'day/evening', path: 'day/evening', title: 'يومية المساء', group: 'day', nav: 'day', order: 3, component: DayEvening,
    index: [
      { label: 'المساء · المزاج', to: 'day/evening', note: 'وقت «مساء» يعرض اختيارات اللوحة' },
      { label: 'المساء · الأولويات والحالة', to: 'day/evening?step=2' },
      { label: 'المساء · الامتنان و«في مثل هذا اليوم»', to: 'day/evening?step=3' },
      { label: 'المساء · أُغلق اليوم (قبل الموافقة على الذكاء)', to: 'day/evening?closed=1', note: 'رؤية المساء متوقفة حتى الموافقة' },
      { label: 'المساء · أُغلق اليوم وملخصه', to: 'day/evening?closed=1&consent=1', note: 'بعد الموافقة: سطرا المساء ومصدرهما وسؤال التعمّق و«أسئلة أخرى»' },
      { label: 'المساء · نص يوم أمس لم يُحفظ', to: 'day/evening?draft=yesterday' },
      { label: 'المساء · نص يوم أمس مفتوحاً', to: 'day/evening?draft=held&step=3' },
    ],
  },
  {
    id: 'pair', path: 'pair', title: 'إقران هذا الجهاز', group: 'day', nav: null, chrome: 'bare', order: 9, component: PairPage,
    index: [{ label: 'الإقران', to: 'pair', note: 'ZZZZ9999 كود منتهٍ في المحاكاة، وأي ثماني خانات أخرى تقترن' }],
  },
  {
    id: 'not-found', path: 'not-found', title: 'الصفحة غير موجودة', group: 'day', nav: null, order: 10, component: NotFoundPage,
    index: [{ label: 'الصفحة غير موجودة', to: 'not-found', note: 'التصميم المقترح لبديل القشرة عند رابط لا صفحة له' }],
  },
]
