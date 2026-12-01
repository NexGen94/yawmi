/* Group «التقويم» (W8): week, month and agenda under «اليوم» (G C on tablet and desk). The index lists
   the three views and a month with no log yet, so the sweep covers them with each page state. */
import type { PageDef } from '@/router/types'
import CalendarPage from './CalendarPage'

export const routes: PageDef[] = [
  {
    id: 'calendar', path: 'calendar', title: 'التقويم', group: 'calendar', nav: 'calendar', order: 1, component: CalendarPage,
    index: [
      { label: 'التقويم · الشهر', to: 'calendar?view=month', note: 'شبكة WAI-ARIA، الهجري بجانب الميلادي، ولوحة اليوم المحدّد' },
      { label: 'التقويم · الأسبوع', to: 'calendar?view=week', note: 'سبعة أيام بعدّادات الرموز' },
      { label: 'التقويم · الأجندة', to: 'calendar?view=agenda', note: 'الأيام الأربعة عشر القادمة، يوماً يوماً' },
      { label: 'التقويم · يوم في شهر آخر', to: 'calendar?view=month&d=2026-12-10', note: 'أيام مجدولة بلا سجل بعد' },
    ],
  },
]
