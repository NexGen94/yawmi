/* Group «المهام» (features round, N3): the one-time tasks page under «التقدّم», between العادات and
   الأهداف (G T on tablet and desk). Task 1 registers a placeholder so the switch, the tab bar, the rail
   and the side panel work end to end; the tasks page task replaces `component` (TasksPage) and adds the
   sub-routes to `index` (scopes, ?group=goal, ?goal=, ?new=1, ?task=). Data: src/data/tasks.ts. */
import type { PageDef } from '@/router/types'
import { Placeholder } from '@/shell'

function TasksPlaceholder() {
  return <Placeholder title="المهام" note="المهام لمرة واحدة: اليوم، والقادمة، وبلا موعد، والمنجزة." />
}

export const routes: PageDef[] = [
  {
    id: 'tasks', path: 'tasks', title: 'المهام', group: 'tasks', nav: 'tasks', order: 1, component: TasksPlaceholder,
    index: [{ label: 'المهام', to: 'tasks', note: 'صفحة مؤقتة حتى تُبنى صفحة المهام' }],
  },
]
