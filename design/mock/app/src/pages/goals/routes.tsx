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
      { label: 'الأهداف · الشجرة', to: 'goals?view=tree', note: 'الأهداف الكبيرة بمجالاتها، وكل هدف كبير يتوسّع' },
      { label: 'الأهداف · الجدول', to: 'goals?view=table&table=milestones', note: 'الأهداف الكبيرة والمحطات والأهداف، واختيار الأعمدة' },
      { label: 'الأهداف · الخط الزمني', to: 'goals?view=timeline', note: 'السنة الحالية أو الخطة كاملة' },
      { label: 'الأهداف · الآفاق', to: 'goals?view=horizons' },
      { label: 'الأهداف · الأقرب استحقاقاً', to: 'goals?view=due', note: 'والمتأخر أولاً بأفعاله: إنجاز، ونقل الموعد' },
      { label: 'الأهداف · المتأخر (من «عرض الكل»)', to: 'goals?view=late', note: 'والمهام المتأخرة بـ«لليوم»' },
      { label: 'الأهداف · الجارية', to: 'goals?active=1', note: '«عرض الكل (n)» من «أهدافي الجارية»: الأهداف الجارية نفسها، المثبّتة أولاً' },
    ],
  },
  { id: 'mission', path: 'mission', title: 'رسالتي ورؤيتي', group: 'goals', nav: 'goals', order: 9, component: MissionPage },
  {
    id: 'goals/detail', path: 'goals/:ref', title: 'تفاصيل الهدف', group: 'goals', nav: 'goals', order: 2, component: GoalDetail,
    index: [
      { label: 'تفاصيل هدف متأخر', to: 'goals/g-o4-1', note: 'خطّا الوتيرة، والمحطات، والمهام، والسجل المعلّق' },
      { label: 'تحت الهدف · المهام وحدها', to: 'goals/g-o3-1?filter=tasks', note: 'المرشّح: الكل · عادات · مهام' },
      { label: 'تحت الهدف · إضافة (ثلاثة خيارات)', to: 'goals/g-o3-1?add=menu', note: 'ورقة في 390 ونافذة في 768 و1440' },
      { label: 'تحت الهدف · ربط عادة قائمة', to: 'goals/g-o3-1?add=link', note: 'بحث، وقائمة اختيار، والعدد في زر الربط' },
      { label: 'تحت الهدف · عادة جديدة', to: 'habits/new?source=goal&goal=g-o3-1&return=goals/g-o3-1', note: 'محرّر العادة مربوطاً بالهدف' },
      { label: 'تحت الهدف · مهمة', to: 'goals/g-o3-1?add=task', note: 'نموذج المهمة بالهدف محدَّداً' },
      { label: 'تحت الهدف · التعديل', to: 'goals/g-o3-1?edit=1', note: 'فكّ الربط على العادات، والحذف على المهام' },
      { label: 'تفاصيل هدف على الوتيرة', to: 'goals/g-o3-1' },
      { label: 'تفاصيل هدف كبير', to: 'goals/O4', note: 'أهدافه ومحطاته وعاداته' },
      { label: 'تفاصيل هدف كبير لم يبدأ', to: 'goals/O12' },
      { label: 'تفاصيل محطة', to: 'goals/m-o4-u3' },
      { label: 'معرّف غير موجود', to: 'goals/x-404' },
    ],
  },
]
