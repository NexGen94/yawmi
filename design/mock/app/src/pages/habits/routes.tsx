/* Group «العادات» (Phase 5 owns this folder): القائمة بفلاتر الحالة، وتفاصيل العادة، والمحرّر (جديدة، وتعديل، ومن هدف)، والمؤشر وحواره. */
import type { PageDef } from '@/router/types'
import { Placeholder } from '@/shell'

export const routes: PageDef[] = [
  { id: 'habits', path: 'habits', title: 'العادات', group: 'habits', nav: 'habits', order: 1, component: () => <Placeholder title="العادات" group="العادات" /> },
  { id: 'habits/new', path: 'habits/new', title: 'عادة جديدة', group: 'habits', nav: 'habits', order: 3, component: () => <Placeholder title="عادة جديدة" group="العادات" /> },
  { id: 'habits/detail', path: 'habits/:code', title: 'تفاصيل العادة', group: 'habits', nav: 'habits', order: 2, index: [{ label: 'تفاصيل العادة', to: 'habits/read-20' }], component: ({ params }) => <Placeholder title="تفاصيل العادة" group="العادات" note={`الرمز: ${params.code}`} /> },
]
