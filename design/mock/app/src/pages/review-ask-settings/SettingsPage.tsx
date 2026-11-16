/* `#settings?section=…` (web pages/settings): the same eleven sections in their order, in four tabs
   (02-ia §2.6: أنا · التذكيرات · الذكاء · الجهاز والعرض), so the page is no longer one 4500px column
   (ع20). 1440: a sticky index of the four groups and their sections beside the chosen group. 768: the
   tabs as a segmented control over the group. 390: the tabs, the connection and sync line, then the
   group. `?section=memory` opens its group and brings the section into view. */
import { useEffect } from 'react'
import { SETTINGS, SYNC } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { setMock } from '@/mock/state'
import { hrefOf } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader, useConnection } from '@/shell'
import { Icon, Segmented, Skeleton, StateFrame, cx } from '@/ui'
import {
  AiSection, AiStyleSection, DayRemindersSection, DeviceSection, DisplaySection, LensesSection, MemorySection,
  NotificationsSection, ProfileSection, ShortcutsSection, TargetsSection,
} from './settings-sections'
import { setRas } from './ras-store'
import './ras.css'

type Group = 'me' | 'reminders' | 'ai' | 'device'
const GROUPS: { id: Group; title: string; icon: 'user' | 'bell' | 'sparkle' | 'phone'; sections: string[] }[] = [
  { id: 'me', title: 'أنا', icon: 'user', sections: ['profile', 'targets'] },
  { id: 'reminders', title: 'التذكيرات', icon: 'bell', sections: ['notifications', 'reminders'] },
  { id: 'ai', title: 'الذكاء', icon: 'sparkle', sections: ['ai', 'ai-style', 'lenses', 'memory'] },
  { id: 'device', title: 'الجهاز والعرض', icon: 'phone', sections: ['display', 'device', 'shortcuts'] },
]
const SECTION_VIEW: Record<string, () => React.ReactElement> = {
  profile: ProfileSection, targets: TargetsSection, notifications: NotificationsSection, reminders: DayRemindersSection,
  ai: AiSection, 'ai-style': AiStyleSection, lenses: LensesSection, memory: MemorySection,
  display: DisplaySection, device: DeviceSection, shortcuts: ShortcutsSection,
}
const titleOf = (id: string) => SETTINGS.sections.find((s) => s.id === id)?.title ?? id

function groupOf(section: string | undefined): Group {
  if (!section) return 'me'
  const g = GROUPS.find((x) => x.id === section || x.sections.includes(section))
  return g?.id ?? 'me'
}

function SyncLine() {
  const c = useConnection()
  return (
    <p className="st-sync" role="status">
      <span className={cx('as-dot', !c.offline && 'on')} aria-hidden="true" />
      {c.offline ? `بلا اتصال ${SYNC.offlineSince}` : `متصل · آخر مزامنة ${SYNC.lastSync}`}
      {c.detail && ` · ${c.detail}`}
    </p>
  )
}

function Index({ group, section }: { group: Group; section?: string }) {
  return (
    <nav className="st-index" aria-label="أقسام الإعدادات">
      {GROUPS.map((g) => (
        <div key={g.id} className={cx('st-ig', g.id === group && 'on')}>
          <a className="st-ig-h" href={hrefOf(`settings?section=${g.id}`)} aria-current={g.id === group && (!section || section === g.id) ? 'page' : undefined}>
            <Icon name={g.icon} size="s" />{g.title}
          </a>
          <ul>
            {g.sections.map((s) => (
              <li key={s}><a href={hrefOf(`settings?section=${s}`)} aria-current={section === s ? 'location' : undefined}>{titleOf(s)}</a></li>
            ))}
          </ul>
        </div>
      ))}
      <SyncLine />
    </nav>
  )
}

function GroupBody({ group }: { group: Group }) {
  const g = GROUPS.find((x) => x.id === group)!
  return (
    <div className="st-group">
      {g.sections.map((s) => {
        const V = SECTION_VIEW[s]
        return <V key={s} />
      })}
    </div>
  )
}

function SettingsSkeleton() {
  return (
    <div className="st-group">
      <Skeleton card h={260} shape="card" />
      <Skeleton card h={200} shape="card" />
    </div>
  )
}

export default function SettingsPage({ query }: PageProps) {
  const layout = useLayout()
  const section = query.section
  const group = groupOf(section)
  // `?update=1` (index entry): show the update-available state of the shell banner
  useEffect(() => { if (query.update === '1') setMock({ update: true }) }, [query.update])
  // `?push=on` (index entry, G3): notifications already on, so «إيقاف الإشعارات» shows
  useEffect(() => { if (query.push === 'on') setRas({ push: 'on' }) }, [query.push])
  // a section link brings its card into view
  useEffect(() => {
    if (!section || GROUPS.some((g) => g.id === section)) return
    const t = window.setTimeout(() => document.getElementById(`st-${section}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60)
    return () => window.clearTimeout(t)
  }, [section])

  const frame = {
    skeleton: <SettingsSkeleton />,
    errorText: 'تعذّرت قراءة الإعدادات الآن. هذه آخر نسخة محفوظة، والحفظ معطّل حتى تُقرأ.',
    offlineText: 'الإعدادات من آخر نسخة محفوظة. الحفظ يعود مع الاتصال.',
    staleText: `آخر مزامنة ${SYNC.lastSync}`,
  }
  const tabs = (
    <Segmented
      label="مجموعات الإعدادات"
      layout={layout === 'phone' ? 'scroll' : 'fit'}
      value={group}
      options={GROUPS.map((g) => ({ id: g.id, label: g.title, icon: g.icon, to: `settings?section=${g.id}` }))}
    />
  )

  if (layout === 'desk') {
    return (
      <>
        <PageHeader title="الإعدادات" meta={`${GROUPS.find((g) => g.id === group)!.title} · ${GROUPS.find((g) => g.id === group)!.sections.map(titleOf).join('، ')}`} />
        <div className="st-grid">
          <Index group={group} section={section} />
          <StateFrame {...frame}><GroupBody group={group} /></StateFrame>
        </div>
      </>
    )
  }
  return (
    <>
      <PageHeader title="الإعدادات" meta="أحد عشر قسماً في أربع مجموعات" />
      {tabs}
      {layout === 'phone' && <SyncLine />}
      <StateFrame {...frame}><GroupBody group={group} /></StateFrame>
    </>
  )
}
