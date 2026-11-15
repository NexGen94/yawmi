/* Group «الأهداف» (Phase 5 owns this folder): العروض الخمسة، وتفاصيل الهدف بخطّي الوتيرة، والتعديل والسجل المعلّق، والمهام، والمؤشرات والمتأخرات، و«رسالتي ورؤيتي». */
import type { PageDef } from '@/router/types'
import { Placeholder } from '@/shell'

export const routes: PageDef[] = [
  { id: 'goals', path: 'goals', title: 'الأهداف', group: 'goals', nav: 'goals', order: 1, component: () => <Placeholder title="الأهداف" group="الأهداف" /> },
  { id: 'goals/detail', path: 'goals/:ref', title: 'تفاصيل الهدف', group: 'goals', nav: 'goals', order: 2, index: [{ label: 'تفاصيل الهدف', to: 'goals/g-o4-1' }], component: ({ params }) => <Placeholder title="تفاصيل الهدف" group="الأهداف" note={`المرجع: ${params.ref}`} /> },
  { id: 'mission', path: 'mission', title: 'رسالتي ورؤيتي', group: 'goals', nav: 'goals', order: 9, component: () => <Placeholder title="رسالتي ورؤيتي" group="الأهداف" /> },
]
