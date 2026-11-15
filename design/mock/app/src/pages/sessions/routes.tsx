/* Group «الجلسات» (Phase 5 owns this folder): التركيز بكل مراحله، والتنفّس بكل مراحله. */
import type { PageDef } from '@/router/types'
import { Placeholder } from '@/shell'

export const routes: PageDef[] = [
  { id: 'focus', path: 'focus', title: 'التركيز', group: 'sessions', nav: 'focus', order: 1, component: () => <Placeholder title="التركيز" group="الجلسات" /> },
  { id: 'breath', path: 'breath', title: 'التنفّس', group: 'sessions', nav: 'breath', aurora: 'breath', order: 2, component: () => <Placeholder title="التنفّس" group="الجلسات" /> },
]
