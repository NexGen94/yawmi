/* Group «المهام» (features round, N3): the one-time tasks page under «التقدّم», between العادات and
   الأهداف (G T on tablet and desk). Data: src/data/tasks.ts. The index lists every scope, the goal
   grouping, a goal filter and the form open (new and edit) so the sweep covers them. */
import type { PageDef } from '@/router/types'
import TasksPage from './TasksPage'

export const routes: PageDef[] = [
  {
    id: 'tasks', path: 'tasks', title: 'المهام', group: 'tasks', nav: 'tasks', order: 1, component: TasksPage,
    index: [
      { label: 'المهام · اليوم', to: 'tasks', note: 'المتأخرة أولاً مع «نقل الكل إلى اليوم»، ثم مهام اليوم' },
      { label: 'المهام · القادمة', to: 'tasks?scope=upcoming' },
      { label: 'المهام · بلا موعد', to: 'tasks?scope=nodate' },
      { label: 'المهام · المنجزة', to: 'tasks?scope=done' },
      { label: 'المهام · تجميع بالهدف', to: 'tasks?group=goal' },
      { label: 'المهام · هدف واحد (O4)', to: 'tasks?goal=g-o4-1' },
      { label: 'المهام · مهمة جديدة (النموذج مفتوح)', to: 'tasks?new=1' },
      { label: 'المهام · تعديل مهمة (النموذج مفتوح)', to: 'tasks?task=t-2' },
    ],
  },
]
