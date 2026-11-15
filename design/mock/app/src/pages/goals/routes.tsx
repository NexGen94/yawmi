/* Group «الأهداف» (Phase 5): the five views (?view= tree · table · timeline · horizons · due, and
   ?view=late from the home page), the goal detail with the two pace lines, the edits and their
   pending log, the tasks, the indicator and the late items, and «رسالتي ورؤيتي». */
import type { PageDef } from '@/router/types'
import GoalDetail from './GoalDetail'
import GoalsPage from './GoalsPage'
import MissionPage from './MissionPage'

export const routes: PageDef[] = [
  {
    id: 'goals', path: 'goals', title: 'الأهداف', group: 'goals', nav: 'goals', order: 1, component: GoalsPage,
    index: [
      { label: 'الأهداف · الشجرة', to: 'goals?view=tree', note: 'المخرجات بمجالاتها، وكل مخرج يتوسّع' },
      { label: 'الأهداف · الجدول', to: 'goals?view=table&table=milestones', note: 'المخرجات والمحطات والأهداف، واختيار الأعمدة' },
      { label: 'الأهداف · الخط الزمني', to: 'goals?view=timeline', note: 'السنة الحالية أو الخطة كاملة' },
      { label: 'الأهداف · الآفاق', to: 'goals?view=horizons' },
      { label: 'الأهداف · الأقرب استحقاقاً', to: 'goals?view=due', note: 'والمتأخر أولاً بأفعاله: إنجاز، ونقل الموعد' },
      { label: 'الأهداف · المتأخر (من «عرض الكل»)', to: 'goals?view=late' },
    ],
  },
  { id: 'mission', path: 'mission', title: 'رسالتي ورؤيتي', group: 'goals', nav: 'goals', order: 9, component: MissionPage },
  {
    id: 'goals/detail', path: 'goals/:ref', title: 'تفاصيل الهدف', group: 'goals', nav: 'goals', order: 2, component: GoalDetail,
    index: [
      { label: 'تفاصيل هدف متأخر', to: 'goals/g-o4-1', note: 'خطّا الوتيرة، والمحطات، والمهام، والسجل المعلّق' },
      { label: 'تفاصيل هدف على الوتيرة', to: 'goals/g-o3-1' },
      { label: 'تفاصيل مخرج', to: 'goals/O4', note: 'أهدافه ومحطاته وعاداته' },
      { label: 'تفاصيل مخرج لم يبدأ', to: 'goals/O12' },
      { label: 'تفاصيل محطة', to: 'goals/m-o4-u3' },
      { label: 'معرّف غير موجود', to: 'goals/x-404' },
    ],
  },
]
