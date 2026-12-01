/* `#review?tab=week|journal|mood` (web pages/review): what happened this week, the journal of the
   days, and the mood. The tab lives in the URL (02-ia §2.6). On a phone the shell puts the
   «العادات · الأهداف · المراجعة» switch above; the tabs here are the page's own. */
import { withHijri } from '@/lib/hijri'
import { REVIEW_WEEK, TODAY } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import { Segmented } from '@/ui'
import ReviewJournal from './ReviewJournal'
import ReviewMood from './ReviewMood'
import ReviewWeek from './ReviewWeek'
import './ras.css'

type Tab = 'week' | 'journal' | 'mood'
const TABS: { id: Tab; label: string; icon: 'cal' | 'book' | 'smile' }[] = [
  { id: 'week', label: 'الأسبوع', icon: 'cal' },
  { id: 'journal', label: 'السجل', icon: 'book' },
  { id: 'mood', label: 'المزاج', icon: 'smile' },
]

export default function ReviewPage({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const tab: Tab = (TABS.find((t) => t.id === query.tab)?.id ?? 'week') as Tab
  const isReviewDay = TODAY.weekday === REVIEW_WEEK.reviewDay
  const tabs = (
    <Segmented
      className="rv-tabs"
      label="قسم المراجعة"
      layout={layout === 'phone' ? 'fill' : 'fit'}
      value={tab}
      onChange={(id) => setQuery({ tab: id === 'week' ? undefined : id })}
      options={TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon }))}
    />
  )
  return (
    <>
      <PageHeader
        title="المراجعة"
        meta={`الأسبوع ${withHijri(REVIEW_WEEK.range)}${isReviewDay ? ' · اليوم يوم المراجعة' : ''}`}
        actions={layout === 'phone' ? undefined : tabs}
      />
      {layout === 'phone' && tabs}
      {tab === 'week' && <ReviewWeek />}
      {tab === 'journal' && <ReviewJournal />}
      {tab === 'mood' && <ReviewMood />}
    </>
  )
}
