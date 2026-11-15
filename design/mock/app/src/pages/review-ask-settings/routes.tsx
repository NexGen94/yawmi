/* Group «المراجعة واسأل والإعدادات» (Phase 5 owns this folder): المراجعة، و«اسأل» (الصفحة والدرج)، والإعدادات، وتنبيه التحديث.
   `layers.ask` is the body of the ask sheet/drawer that the shell opens from the round button, the
   header capsule, Ctrl+K and «/». Replace AskBody with the real one. */
import type { PageDef } from '@/router/types'
import type { ShellLayers } from '@/router/router'
import { Placeholder } from '@/shell'

function AskBody() {
  return <p className="t-label">محتوى «اسأل» تبنيه هذه المجموعة في المرحلة 5.</p>
}

export const routes: PageDef[] = [
  { id: 'review', path: 'review', title: 'المراجعة', group: 'review-ask-settings', nav: 'review', order: 1, component: () => <Placeholder title="المراجعة" group="المراجعة واسأل والإعدادات" /> },
  { id: 'ask', path: 'ask', title: 'اسأل', group: 'review-ask-settings', nav: 'ask', hideAsk: true, order: 2, component: () => <Placeholder title="اسأل" group="المراجعة واسأل والإعدادات" /> },
  { id: 'settings', path: 'settings', title: 'الإعدادات', group: 'review-ask-settings', nav: 'settings', order: 3, component: () => <Placeholder title="الإعدادات" group="المراجعة واسأل والإعدادات" /> },
]

export const layers: Partial<ShellLayers> = { ask: AskBody }
