/* «الأهداف»: the board's desktop artboard «الأهداف», made whole.
   Order (02-ia §2.2, ع10): the title with its numbers, the ONE primary «مراجعة التعديلات المعلّقة»
   (opens the drawer, a sheet on a phone), the five views in one switch that never cuts an option
   (on a phone one row that scrolls sideways, gate B), the cycle's pace as one summary card whose cycle and domains unfold, then
   the view. The view and the table live in the URL (?view=, ?table=); «عرض الكل» of the home page's
   late list (?view=late) opens «الأقرب استحقاقاً» with the late items first.
   (Task 7) A quiet chip «الجارية (n)» beside the views (`?active=1`, the home card's «عرض الكل (n)»)
   lists the n goals worked on now instead of the view; pressed again, or «كل الأهداف», it clears. */
import { useState } from 'react'
import { CYCLE_PACE, GOALS, OUTCOMES, TODAY } from '@/data/mock'
import { NO_DOMAIN, useDomainGroups, useDomains } from '@/data/domains'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  Badge, Button, Card, CardHeader, Chip, Code, Disclosure, RangeMeter, SegBar, Segmented, Skeleton, StatNumber, StateFrame, Tile, countWord, usePageState,
} from '@/ui'
import { ActiveView, useActiveList } from './ActiveList'
import { DateTile } from './bits'
import { DueView } from './DueView'
import { GoalHierarchy, VisionBoard } from './hierarchy'
import { HorizonsView } from './HorizonsView'
import { TABLE_LABELS, type TableId } from './mock-extra'
import { allMilestones, cycleStart, dayLabel, daysBetween, isLate, isoOf, ordOf, pendingOf, relative, useGoals } from './model'
import { PendingLayer } from './PendingLayer'
import { TableView } from './TableView'
import { TimelineView } from './TimelineView'
import { TreeView } from './TreeView'
import './goals.css'

type View = 'tree' | 'table' | 'timeline' | 'horizons' | 'due'
const VIEWS: { id: View; label: string; icon: 'tree' | 'grid' | 'clock' | 'layers' | 'flag' }[] = [
  { id: 'tree', label: 'الشجرة', icon: 'tree' },
  { id: 'table', label: 'الجدول', icon: 'grid' },
  { id: 'timeline', label: 'الخط الزمني', icon: 'clock' },
  { id: 'horizons', label: 'الآفاق', icon: 'layers' },
  { id: 'due', label: 'الأقرب استحقاقاً', icon: 'flag' },
]
const parseView = (v?: string): View => (v === 'late' ? 'due' : (VIEWS.find((x) => x.id === v)?.id ?? 'tree'))
const parseTable = (t?: string): TableId => ((Object.keys(TABLE_LABELS) as TableId[]).includes(t as TableId) ? (t as TableId) : 'milestones')

const COUNTS = {
  on: OUTCOMES.filter((o) => o.status === 'on').length,
  behind: OUTCOMES.filter((o) => o.status === 'behind').length,
  ahead: OUTCOMES.filter((o) => o.status === 'ahead').length,
}
const CYCLE_END = isoOf(ordOf(cycleStart(2)) - 1)

/* ---------- the summary: the cycle's pace, its cycle and its domains ---------- */
function CycleAndDomains() {
  const c = TODAY.cycle
  const show = useDomains((s) => s.show)
  const groups = useDomainGroups()
  return (
    <div className="gl-cyc">
      <div className="gl-cyc-line">
        <Tile icon="layers" hue="bre" />
        <div className="grow">
          <b>{`الدورة ${c.number} · اليوم ${c.day} من ${c.length}`}</b>
          <span className="t-small">{`${dayLabel(cycleStart(c.number))} إلى ${dayLabel(CYCLE_END)}`}</span>
        </div>
      </div>
      <SegBar value={(c.day / c.length) * 100} hue="bre" icon="layers" caption="تقدّم الدورة" spoken={`مضى ${c.day} يوماً من ${c.length} في الدورة ${c.number}`} inset />
      {show && <div className="gl-doms">
        {groups.map((d) => {
          const all = d.outcomes
          const os = all.filter((o) => o.status !== 'not-started')
          const avg = os.length ? Math.round(os.reduce((a, o) => a + o.pace, 0) / os.length) : null
          return (
            <a key={d.key} className={`gl-dom t-${d.hue}`} href={hrefOf(`goals?view=tree&domain=${d.key}`)}>
              <Tile icon={d.icon} hue={d.hue} />
              <span className="grow">
                <b>{d.title}</b>
                <span className="gl-dom-codes">{all.map((o) => <span key={o.code}><Code>{o.code}</Code> <span className="n">{o.status === 'not-started' ? '–' : `${o.pace}%`}</span></span>)}</span>
              </span>
              <span className="gl-dom-avg"><span className="n">{avg == null ? '–' : `${avg}%`}</span><small>{all.length === 0 ? 'لا أهداف كبيرة' : d.key === 'none' ? (all.length > 1 ? 'متوسط المجموعة' : 'إنجاز الهدف الكبير') : all.length > 1 ? 'متوسط المجال' : 'إنجاز المجال'}</small></span>
            </a>
          )
        })}
      </div>}
    </div>
  )
}

function PaceSummary() {
  const layout = useLayout()
  const show = useDomains((s) => s.show)
  const groups = useDomainGroups()
  const cycleWord = show ? 'الدورة والمجالات' : 'الدورة'
  const none = groups.find((g) => g.key === 'none')?.outcomes.length ?? 0
  // the meter reads the pace as a ratio: «على الوتيرة» (the required line) in the middle, late to the right
  const meter = <RangeMeter value={Math.round((50 * CYCLE_PACE.pace) / CYCLE_PACE.required)} required={50} spoken={`وتيرة الدورة كلها: ${CYCLE_PACE.pace}% منجز مقابل ${CYCLE_PACE.required}% مطلوب حتى اليوم؛ ${COUNTS.on} على الوتيرة، و${COUNTS.behind} خلف الوتيرة، و${COUNTS.ahead} متقدّمة`} />
  const counts = (
    <div className="gl-counts">
      <StatNumber value={COUNTS.on} label="على الوتيرة" hue="hab" />
      <StatNumber value={COUNTS.behind} label="خلف الوتيرة" hue="late" />
      <StatNumber value={COUNTS.ahead} label="متقدّم" hue="foc" />
    </div>
  )
  if (layout === 'phone') {
    return (
      <Disclosure
        summary={<span className="gl-sum-line"><b>وتيرة الدورة</b><span className="t-small">{`${COUNTS.on} على الوتيرة · ${COUNTS.behind} خلف الوتيرة · ${COUNTS.ahead} متقدّم`}</span></span>}
        note={cycleWord}
      >
        {meter}
        {counts}
        <CycleAndDomains />
      </Disclosure>
    )
  }
  return (
    <Card className="gl-sum">
      <div className="gl-sum-top">
        <div className="gl-sum-meter">
          <CardHeader title="وتيرة الدورة كلها" sub="الخط العمودي: المطلوب حتى اليوم" level={2} />
          {meter}
        </div>
        {counts}
      </div>
      <Disclosure summary={cycleWord} note={show ? `الدورة ${TODAY.cycle.number} · ${groups.filter((g) => g.key !== 'none').length} مجالات${none ? `، و${countWord(none, 'هدف كبير')} ${NO_DOMAIN}` : ''}` : `الدورة ${TODAY.cycle.number}`}>
        <CycleAndDomains />
      </Disclosure>
    </Card>
  )
}

/** The board's «الأقرب استحقاقاً» strip under the tree: the three nearest, the late first. */
function DueStrip() {
  const ms = useGoals((s) => s.milestones)
  const all = allMilestones(ms)
  const items = [...all.filter(isLate), ...all.filter((m) => !m.done && daysBetween(TODAY.iso, m.dueIso) >= 0)].slice(0, 3)
  return (
    <Card className="gl-strip">
      <CardHeader icon="cal" hue="late" title="الأقرب استحقاقاً" sub="الأيام السبعة القادمة، والمتأخر أولاً" level={2} end={<a className="btn quiet" href={hrefOf('goals?view=due')}>عرض الكل</a>} />
      <ol className="gl-strip-list">
        {items.map((m) => (
          <li key={m.id}>
            <a href={hrefOf(`goals/${m.goal}`)} className="gl-strip-it">
              <DateTile iso={m.dueIso} done={m.done} />
              <span className="grow"><b>{m.title}</b><span className="t-small"><Code>{m.outcome}</Code>{` · ${relative(m.dueIso)}`}</span></span>
            </a>
          </li>
        ))}
      </ol>
    </Card>
  )
}

function Skeletons() {
  const layout = useLayout()
  return (
    <div className="gl-skel">
      <Skeleton h={layout === 'phone' ? 100 : 52} shape="card" />
      <Skeleton card h={layout === 'phone' ? 52 : 150} shape="card" />
      <Skeleton w={160} h={18} />
      <div className={layout === 'phone' ? 'gl-nodes one' : 'gl-nodes'}>
        {Array.from({ length: layout === 'phone' ? 3 : 8 }, (_, i) => <Skeleton key={i} card h={150} shape="card" />)}
      </div>
    </div>
  )
}

export default function GoalsPage({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const page = usePageState()
  const [pendOpen, setPendOpen] = useState(false)
  const edits = useGoals((s) => s.edits)
  const pending = pendingOf(edits).length
  const view = parseView(query.view)
  const active = query.active === '1'
  const activeN = useActiveList().length
  const setActive = (on: boolean) => setQuery({ active: on ? '1' : undefined })
  const table = parseTable(query.table)
  const empty = page === 'empty'
  const phone = layout === 'phone'

  // a side road, not the next step of this page (reading a view is): a secondary button with its
  // count, so the goals page has no prominent button (06-review م-2)
  const primary = !empty && pending > 0 && page !== 'loading' && (
    <Button variant="tonal" icon="cloud" size="m" onClick={() => setPendOpen(true)} aria-haspopup="dialog">
      مراجعة التعديلات المعلّقة<Badge tone="hue" hue="foc">{pending}</Badge>
    </Button>
  )
  const meta = `${countWord(OUTCOMES.length, 'هدف كبير')} · ${countWord(GOALS.length, 'هدف')} · ${TODAY.cycle.title}، اليوم ${TODAY.cycle.day} من ${TODAY.cycle.length}`

  const switcher = (
    <Segmented
      className="gl-views"
      label="العرض"
      layout={phone ? 'scroll' : 'fit'}
      // «الجارية» on: no view is shown, so none is selected (a click on any view clears it)
      value={active ? '' : view}
      onChange={(id) => setQuery({ view: id, table: id === 'table' ? table : undefined, domain: undefined, active: undefined })}
      options={VIEWS.map((v) => ({ id: v.id, label: v.label, icon: phone ? undefined : v.icon }))}
    />
  )

  return (
    <>
      <PageHeader title="الأهداف" meta={meta} actions={primary || undefined} />
      <StateFrame
        skeleton={<Skeletons />}
        empty={{ icon: 'target', hue: 'foc', title: 'لا أهداف كبيرة بعد', text: 'اكتب هدفاً كبيراً بكلماتك، وسمِّ مجاله بنفسك. تظهر هنا أهدافه ومحطاته.', action: <Button variant="tonal" icon="plus">هدف كبير جديد</Button> }}
        errorText="تعذّر تحديث الخطة الآن. هذه آخر نسخة محفوظة."
        offlineText="العرض من آخر نسخة محفوظة. التعديل يحتاج اتصالاً."
        staleText="آخر تحديث للخطة: اليوم 12:58"
        className="gl-body"
      >
        <GoalHierarchy />
        <div className="gl-switchrow">
          {switcher}
          <Chip on={active} onClick={() => setActive(!active)}>{`الجارية (${activeN})`}</Chip>
        </div>
        <PaceSummary />
        {active && <div className="gl-view"><ActiveView onClear={() => setActive(false)} /></div>}
        <div className="gl-view" role="region" aria-label={`عرض ${VIEWS.find((v) => v.id === view)!.label}`} hidden={active}>
          {view === 'tree' && <><VisionBoard /><TreeView domain={query.domain} /><DueStrip /></>}
          {view === 'table' && <TableView table={table} onTable={(t) => setQuery({ table: t })} />}
          {view === 'timeline' && <TimelineView />}
          {view === 'horizons' && <HorizonsView />}
          {view === 'due' && <DueView />}
        </div>
      </StateFrame>
      <PendingLayer open={pendOpen} onOpenChange={setPendOpen} />
    </>
  )
}
