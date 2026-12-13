/* فُتات التنقل تحت رأس الصفحة، على الجهاز اللوحي والمكتبي فقط (الجوال له زر الرجوع). تتبع المسار:
   إن مرّرت الصفحة فتاتها («الأهداف › الهدف الكبير › المحطة») عُرضت كما هي؛ وإلا اشتُقّ الأب من
   تسجيل المسار نفسه، فكل صفحة متداخلة تقول أين هي وكيف ترجع، دون أن تعدّل الصفحات شيئاً.
   نمط: مسار الموضع في أدوات المهام والأهداف الكبرى (الرجوع بخطوة واحدة من أي مستوى). */
import { Icon } from '@/ui'
import { hrefOf, useRoute } from '@/router/router'
import type { Crumb } from './PageHeader'

const HABITS: Crumb = { label: 'العادات', to: 'habits' }
const DAY: Crumb = { label: 'اليوم', to: 'day' }
const GOALS: Crumb = { label: 'الأهداف', to: 'goals' }

/** The parents of a nested page, by its id in the route registry (the page's own title is the last crumb). */
const PARENTS: Record<string, Crumb[]> = {
  'day/morning': [DAY],
  'day/evening': [DAY],
  'habits/first': [HABITS],
  'habits/new': [HABITS],
  'habits/detail': [HABITS],
  'habits/edit': [HABITS],
  'goals/detail': [GOALS],
  mission: [GOALS],
  'focus/session': [{ label: 'التركيز', to: 'focus' }],
  'breath/session': [{ label: 'التنفّس', to: 'breath' }],
  'meditate/session': [{ label: 'التأمل', to: 'meditate' }],
  gallery: [{ label: 'الرئيسية', to: 'home' }],
  'design-system': [{ label: 'الرئيسية', to: 'home' }],
}

/** The trail for the current route: the page's own `crumbs`, else the registry's parents plus the title. */
export function useCrumbs(own: Crumb[] | undefined, title: unknown): Crumb[] {
  const { page } = useRoute()
  if (own && own.length) return own
  const parents = page ? PARENTS[page.id] : undefined
  if (!parents || !page) return []
  return [...parents, { label: typeof title === 'string' && title ? title : page.title }]
}

export function RouteCrumbs({ crumbs }: { crumbs: Crumb[] }) {
  if (!crumbs.length) return null
  return (
    <nav className="crumbs under" aria-label="مسار الصفحة">
      <ol>
        {crumbs.map((c, i) => (
          <li key={i}>
            {c.to && i < crumbs.length - 1 ? <a href={hrefOf(c.to)}>{c.label}</a> : <span aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{c.label}</span>}
            {i < crumbs.length - 1 && <Icon name="chev" size="xs" />}
          </li>
        ))}
      </ol>
    </nav>
  )
}
