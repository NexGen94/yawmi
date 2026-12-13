/* Group «العادات» (Phase 5): القائمة بفلاتر الحالة، وتفاصيل العادة، والمحرّر (جديدة، وتعديل، ومن هدف)،
   والمؤشر وحواره. */
import type { PageDef } from '@/router/types'
import HabitDetail from './HabitDetail'
import FirstHabit from './FirstHabit'
import HabitEditor from './HabitEditor'
import HabitsList from './HabitsList'

export const routes: PageDef[] = [
  {
    id: 'habits', path: 'habits', title: 'العادات', group: 'habits', nav: 'habits', order: 1, component: HabitsList,
    index: [
      { label: 'العادات', to: 'habits', note: 'الفعّالة اليوم، والنظرة على الأسبوع' },
      { label: 'العادات · المنجزة', to: 'habits?status=done' },
      { label: 'العادات · قيد الاستحقاق', to: 'habits?status=late' },
      { label: 'العادات · الكل في الدورة (ومعها المؤرشفة)', to: 'habits?status=all&scope=cycle' },
      { label: 'العادات · الأسبوعية', to: 'habits?status=all&scope=week' },
      { label: 'العادات · تقويم الشهر', to: 'habits?view=month' },
    ],
  },
  {
    id: 'habits/first', path: 'habits/first', title: 'عادتك الأولى', group: 'habits', nav: 'habits', order: 2, component: FirstHabit,
    index: [{ label: 'عادتك الأولى · البداية صغيرة (ثلاث لمسات)', to: 'habits/first', note: 'مجال ثم قالب صغير ثم تذكير اختياري' }],
  },
  {
    id: 'habits/new', path: 'habits/new', title: 'عادة جديدة', group: 'habits', nav: 'habits', order: 3, component: HabitEditor,
    index: [
      { label: 'عادة جديدة · حرة', to: 'habits/new' },
      { label: 'عادة جديدة · من هدف (اختيار الهدف)', to: 'habits/new?source=goal' },
      { label: 'عادة جديدة · من هدف محدد (مسودة جاهزة)', to: 'habits/new?goal=g-o1-1' },
    ],
  },
  {
    id: 'habits/detail', path: 'habits/:code', title: 'تفاصيل العادة', group: 'habits', nav: 'habits', order: 2, component: HabitDetail,
    index: [
      { label: 'تفاصيل العادة · مدة مستحقة', to: 'habits/english-min' },
      { label: 'تفاصيل العادة · بانتظار الإرسال', to: 'habits/read-20' },
      { label: 'تفاصيل العادة · أسبوعية قيد الاستحقاق', to: 'habits/english-talk' },
      { label: 'تفاصيل العادة · امتناع', to: 'habits/no-soda' },
      { label: 'تفاصيل العادة · مؤرشفة', to: 'habits/cold-shower' },
      { label: 'المؤشر وحواره', to: 'habits/english-min?ind=open' },
      // Task 5 (N2): the three 390 tabs (the tablet and desk show every card) and the two layers
      { label: 'تفاصيل العادة · السجل', to: 'habits/english-min?tab=log' },
      { label: 'تفاصيل العادة · الخطة', to: 'habits/english-min?tab=plan' },
      { label: 'تفاصيل العادة · تسجيل يوم فائت', to: 'habits/english-min?tab=log&entry=pick' },
      { label: 'تفاصيل العادة · ملاحظة يوم سابق', to: 'habits/english-min?tab=log&entry=2026-11-12' },
      { label: 'تفاصيل العادة · ملاحظة اليوم', to: 'habits/english-min?entry=today' },
      { label: 'تفاصيل العادة · تغيير الهدف المرتبط', to: 'habits/english-min?tab=plan&goal=pick' },
      { label: 'تفاصيل العادة · امتناع · السجل', to: 'habits/no-soda?tab=log' },
      { label: 'تفاصيل العادة · أسبوعية · الخطة', to: 'habits/english-talk?tab=plan' },
      { label: 'تفاصيل العادة · رمز غير موجود', to: 'habits/unknown' },
    ],
  },
  {
    id: 'habits/edit', path: 'habits/:code/edit', title: 'تعديل العادة', group: 'habits', nav: 'habits', order: 4, component: HabitEditor,
    index: [
      { label: 'تعديل العادة', to: 'habits/read-20/edit' },
      { label: 'تعديل عادة من الخطة (مقفلة إلا المرسى والتذكيرات والهوية)', to: 'habits/morning-journal/edit' },
      { label: 'تعديل عادة امتناع', to: 'habits/no-soda/edit' },
    ],
  },
]
