/* «فهرس الشاشات»: every page the groups registered, with its sub-routes and states. Built from the
   routes, so a page appears here as soon as its group registers it. */
import { ROUTES, hrefOf } from '@/router/router'
import type { PageGroup } from '@/router/types'

const GROUP_TITLE: Record<PageGroup, string> = {
  home: 'الرئيسية',
  day: 'اليوم',
  calendar: 'التقويم',
  habits: 'العادات',
  tasks: 'المهام',
  goals: 'الأهداف',
  sessions: 'الجلسات',
  'review-ask-settings': 'المراجعة واسأل والإعدادات',
}

export function IndexPage() {
  const groups = Object.keys(GROUP_TITLE) as PageGroup[]
  return (
    <div className="idx" dir="rtl" lang="ar">
      <header style={{ display: 'grid', gap: 8 }}>
        <h1>فهرس الشاشات</h1>
        <p>كل شاشة في المحاكاة. شريط الأدوات في الأعلى يبدّل الوضع والمقاس والحالة والوقت لأي شاشة تُفتح من هنا.</p>
      </header>
      {groups.map((g) => {
        const pages = ROUTES.filter((r) => r.group === g).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
        if (!pages.length) return null
        return (
          <section key={g} className="idx-grp" aria-labelledby={`idx-${g}`}>
            <h2 id={`idx-${g}`}>{GROUP_TITLE[g]}</h2>
            <div className="idx-list">
              {pages.flatMap((p) =>
                (p.index ?? [{ label: p.title, to: p.path }]).map((e) => (
                  <a key={e.to} href={hrefOf(e.to)}>
                    <span>{e.label}</span>
                    {e.note && <small>{e.note}</small>}
                    {/* the big goal's internal id is not shown (W8: no O-codes in visible text) */}
                    <code>#{e.to.replace(/(?<![A-Za-z])O\d+(?!\d)/, '…')}</code>
                  </a>
                )),
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}
