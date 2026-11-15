/* Group «الجلسات» (Phase 5): التركيز بكل مراحله، والتنفّس بكل مراحله.
   The idle pages keep the full shell; a running session owns the screen ('immersive'). */
import type { PageDef } from '@/router/types'
import BreathPage from './BreathPage'
import BreathSession from './BreathSession'
import FocusPage from './FocusPage'
import FocusSession from './FocusSession'

export const routes: PageDef[] = [
  {
    id: 'focus', path: 'focus', title: 'التركيز', group: 'sessions', nav: 'focus', order: 1, component: FocusPage,
    index: [
      { label: 'التركيز · الخمول', to: 'focus', note: 'المدد، والمفضلة، و«بدء»، ودرجة اليوم، والساعات، والخطط' },
      { label: 'التركيز · بخطة من المفضلة', to: 'focus?plan=fp-write', note: 'سطر الخطة وسطر الهدف' },
      { label: 'التركيز · من هدف', to: 'focus?goal=g-o4-1', note: '«بدء تركيز» من تفاصيل الهدف' },
    ],
  },
  {
    id: 'focus/session', path: 'focus/session', title: 'جلسة التركيز', group: 'sessions', nav: 'focus', chrome: 'immersive', order: 2, component: FocusSession,
    index: [
      { label: 'التركيز · جارٍ', to: 'focus/session?demo=run', note: 'الحلقة والعدّاد، والنبتة، و«إنهاء»' },
      { label: 'التركيز · تجاوز الوقت', to: 'focus/session?demo=overflow', note: 'العدّاد يصعد، و«تمديد 5 دقائق»' },
      { label: 'التركيز · الختام', to: 'focus/session?demo=wrapup', note: 'التقييم، والخطوة التالية، و«حفظ الجلسة»' },
      { label: 'التركيز · ختام بعد ساعة من المقرر', to: 'focus/session?demo=long', note: '«حفظ بالمدة المقررة»' },
    ],
  },
  {
    id: 'breath', path: 'breath', title: 'التنفّس', group: 'sessions', nav: 'breath', aurora: 'breath', order: 3, component: BreathPage,
    index: [{ label: 'التنفّس · الأساليب', to: 'breath', note: 'الكرة، والمدة، و«بدء»، وعبارة الأمان، والأسبوع، والاختباران' }],
  },
  {
    id: 'breath/session', path: 'breath/session', title: 'جلسة التنفّس', group: 'sessions', nav: 'breath', aurora: 'breath', chrome: 'immersive', order: 4, component: BreathSession,
    index: [
      { label: 'التنفّس · الجلسة', to: 'breath/session?demo=run', note: 'الكرة تكبر وتصغر بنسبة الأسلوب' },
      { label: 'التنفّس · بعد الجلسة', to: 'breath/session?demo=checkin', note: 'السؤال وخياراته الثلاثة و«تجاوز»' },
    ],
  },
]
