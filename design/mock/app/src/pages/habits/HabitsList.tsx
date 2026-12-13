/* العادات: the list with its two filters (status with counts, and scope), the rows in their three
   groups with the four actions of a row, and «نظرة» (week grid or month calendar) from the board.
   The ONE primary is «عادة جديدة». The title of each row opens its detail (02-ia §2.7).
   A row logged here stays in place until the filter or scope changes, so it never vanishes under
   the finger (the app's rule). URL state: ?status= ?scope= ?view= (02-ia §2.6).
   1440: two columns (filters + rows in two columns | نظرة). 768: one column, rows in two columns,
   نظرة below. 390: one column, the current group first, نظرة after the rows. */
import { useState } from 'react'
import { HABIT_GROUPS, type Habit, type HabitGroup } from '@/data/mock'
import { useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import { Button, Card, GroupHeader, NowTag, Segmented, Skeleton, StateFrame } from '@/ui'
import { useHabits } from '@/data/habits'
import { allHabits, hbActions, todayOf, useHb } from './hb-store'
import {
  amount, currentGroup, inScope, lateNote, matches, statusOf, type HabitStatus, type Scope, type StatusFilter,
} from './hb-format'
import { Overview, type OverviewView } from './Overview'
import { RingRow } from './RingRow'
import { streakLine } from './hb-progress'
import { RestDayDialog } from './RestDay'
import './habits.css'

const STATUS_OPTS: { id: StatusFilter; word: string }[] = [
  { id: 'active', word: 'فعّالة' },
  { id: 'done', word: 'منجزة' },
  { id: 'late', word: 'قيد الاستحقاق' },
  { id: 'all', word: 'الكل' },
]
const SCOPE_OPTS: { id: Scope; label: string }[] = [
  { id: 'today', label: 'اليوم' },
  { id: 'week', label: 'الأسبوعية' },
  { id: 'cycle', label: 'الدورة' },
]
const SCOPE_NOTE: Record<Scope, string> = {
  today: 'المجدولة اليوم.',
  week: 'الأسبوعية السارية.',
  cycle: 'كل عادة سارية، مجدولة اليوم أو لا.',
}
const NOTHING: Record<StatusFilter, string> = {
  active: 'لا عادة فعّالة في هذا العرض: كلها منجزة أو قيد الاستحقاق.',
  done: 'لا عادة منجزة في هذا العرض بعد.',
  late: 'لا عادة قيد الاستحقاق في هذا العرض.',
  all: 'لا عادة في هذا العرض.',
}

const parseStatus = (v?: string): StatusFilter => (STATUS_OPTS.some((o) => o.id === v) ? (v as StatusFilter) : 'active')
const parseScope = (v?: string): Scope => (SCOPE_OPTS.some((o) => o.id === v) ? (v as Scope) : 'today')

export default function HabitsList({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const { pageState, time } = useMock()
  const today = useStore((s) => s.habitToday)
  const hb = useHb((s) => s)
  const status = parseStatus(query.status)
  const scope = parseScope(query.scope)
  const view: OverviewView = query.view === 'month' ? 'month' : 'week'
  const empty = pageState === 'empty'
  const [restOpen, setRestOpen] = useState(false)

  // rows logged on this page stay until the filter or scope changes
  const key = `${status}|${scope}`
  const [kept, setKept] = useState<{ key: string; codes: Set<string> }>({ key, codes: new Set() })
  const pinned = kept.key === key ? kept.codes : new Set<string>()
  const keep = (code: string) => setKept((k) => ({ key, codes: new Set([...(k.key === key ? k.codes : []), code]) }))

  const habits = allHabits(hb)
  const scoped = habits.filter((h) => inScope(h, scope))
  const statusMap = new Map<string, HabitStatus>(scoped.map((h) => [h.code, statusOf(h, todayOf(today, h.code))]))
  const counts = Object.fromEntries(STATUS_OPTS.map((o) => [o.id, scoped.filter((h) => matches(statusMap.get(h.code)!, o.id)).length])) as Record<StatusFilter, number>
  const shown = scoped.filter((h) => matches(statusMap.get(h.code)!, status) || pinned.has(h.code))
  const inForce = habits.filter((h) => !h.archived).length
  const archived = habits.length - inForce

  const choose = (next: { status?: StatusFilter; scope?: Scope }) => {
    setKept({ key: '', codes: new Set() })
    setQuery({ status: next.status ?? status, scope: next.scope ?? scope })
  }

  const newBtn = <Button variant="primary" icon="plus" to="habits/new" size={layout === 'phone' ? 'm' : undefined}>عادة جديدة</Button>
  const restBtn = <Button variant="quiet" size="m" icon="leaf" onClick={() => setRestOpen(true)}>يوم راحة</Button>
  const header = (
    <>
    <RestDayDialog open={restOpen} onOpenChange={setRestOpen} />
    <PageHeader
      title="العادات"
      // the header and «الكل» agree: «الكل» counts the archived habit too, so the header says it (م-5)
      meta={empty ? 'لا عادات بعد' : archived ? `${inForce} سارية في الدورة · ${archived} مؤرشفة` : `${amount(inForce, 'عادة')} سارية في الدورة`}
      actions={layout === 'phone' ? undefined : <>{restBtn}{newBtn}</>}
    />
    </>
  )

  const filters = (
    <div className="hb-filters" role="group" aria-label="ترشيح العادات">
      <Segmented
        label="الحالة"
        className="hb-status"
        layout={layout === 'phone' ? 'scroll' : 'fill'}
        value={status}
        onChange={(id) => choose({ status: id as StatusFilter })}
        options={STATUS_OPTS.map((o) => ({ id: o.id, label: `${o.word} ${counts[o.id]}` }))}
      />
      <div className="hb-scope">
        <Segmented label="النطاق" layout="fit" value={scope} onChange={(id) => choose({ scope: id as Scope })} options={SCOPE_OPTS} />
        {layout === 'phone' ? <span className="hb-pbtns">{restBtn}{newBtn}</span> : <p className="t-small">{SCOPE_NOTE[scope]} المؤرشفة تتبع الحالة وحدها.</p>}
      </div>
      {layout === 'phone' && scope !== 'today' && <p className="t-small">{SCOPE_NOTE[scope]} المؤرشفة تتبع الحالة وحدها.</p>}
    </div>
  )

  const groups = (two: boolean) =>
    shown.length === 0 ? (
      <div className="hb-nothing">
        <p>{NOTHING[status]}</p>
        {status !== 'all' && <Button variant="quiet" onClick={() => choose({ status: 'all' })}>عرض الكل</Button>}
      </div>
    ) : (
      <Groups habits={shown} statusMap={statusMap} two={two} current={currentGroup[time]} onLogged={keep} />
    )

  const overview = <Overview habits={shown} today={today} view={view} onView={(v) => setQuery({ view: v })} />
  const emptyState = {
    icon: 'plus' as const,
    title: 'لا عادات بعد',
    text: 'البداية بخطوة صغيرة: مجال، ثم قالب، ثم تذكير اختياري، في أقل من دقيقة. أو عادتك بكلماتك من «عادة جديدة».',
    action: <span className="hb-pbtns"><Button variant="primary" icon="sparkle" to="habits/first">البداية صغيرة</Button>{layout === 'phone' ? newBtn : null}</span>,
  }
  const errorText = 'تعذّر تحديث العادات الآن. هذه آخر نسخة محفوظة، والتسجيل يُحفظ ويُرسل حين يعود الخادم.'
  const offlineText = 'التسجيل يُحفظ على هذا الجهاز ويُرسل عند عودة الاتصال. وحفظ عادة جديدة ينتظر الاتصال.'

  if (layout === 'desk') {
    return (
      <>
        {header}
        <StateFrame skeleton={<ListSkeleton desk />} empty={emptyState} errorText={errorText} offlineText={offlineText}>
          <div className="hb-dgrid">
            <Card className="hb-main">
              {filters}
              {groups(true)}
            </Card>
            <div className="hb-side">{overview}</div>
          </div>
        </StateFrame>
      </>
    )
  }
  if (layout === 'tablet') {
    return (
      <>
        {header}
        <StateFrame skeleton={<ListSkeleton desk />} empty={emptyState} errorText={errorText} offlineText={offlineText}>
          <Card className="hb-main">
            {filters}
            {groups(true)}
          </Card>
          {overview}
        </StateFrame>
      </>
    )
  }
  return (
    <>
      {header}
      <StateFrame skeleton={<ListSkeleton />} empty={emptyState} errorText={errorText} offlineText={offlineText} className="hb-col">
        {filters}
        {groups(false)}
        {overview}
      </StateFrame>
    </>
  )
}

/** The rows in their three groups, the current group first with «الآن». */
export function Groups({ habits, statusMap, two, current, onLogged }: {
  habits: Habit[]
  statusMap: Map<string, HabitStatus>
  two?: boolean
  current: HabitGroup
  onLogged?: (code: string) => void
}) {
  const today = useStore((s) => s.habitToday)
  const hs = useHabits((s) => s)
  const order = [current, ...HABIT_GROUPS.map((g) => g.key).filter((k) => k !== current)]
  const act = (code: string, f: (c: string) => void) => () => {
    onLogged?.(code)
    f(code)
  }
  return (
    <div className="hb-groups">
      {order.map((g) => {
        const meta = HABIT_GROUPS.find((x) => x.key === g)!
        const rows = habits.filter((h) => h.group === g)
        if (rows.length === 0) return null
        const done = rows.filter((h) => statusMap.get(h.code) === 'done').length
        return (
          <section key={g} className="hb-group" aria-labelledby={`hbg-${g}`}>
            <GroupHeader title={meta.title} id={`hbg-${g}`} level={2}>
              {g === current && <NowTag />}
              <span className="grow" />
              <span>{`${done} من ${rows.length} منجزة`}</span>
            </GroupHeader>
            <div className={two ? 'rows2' : 'rows'}>
              {rows.map((h) => {
                const t = todayOf(today, h.code)
                const st = statusMap.get(h.code)
                return (
                  <RingRow
                    key={h.code}
                    habit={h}
                    today={t}
                    streak={streakLine(h, hs, t).word}
                    late={st === 'late' && t.state === 'due' ? lateNote(h, t) : undefined}
                    disabledNote={h.archived ? 'مؤرشفة · لا تُسجَّل' : undefined}
                    onTick={act(h.code, hbActions.tick)}
                    onUntick={act(h.code, hbActions.untick)}
                    onStep={act(h.code, hbActions.step)}
                    onSkip={act(h.code, hbActions.skip)}
                    onUnskip={act(h.code, hbActions.unskip)}
                    onSlip={act(h.code, hbActions.slip)}
                  />
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function ListSkeleton({ desk }: { desk?: boolean }) {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => <Skeleton key={i} h={68} shape="row" />)
  if (desk) {
    return (
      <div className="hb-dgrid">
        <div className="card hb-main">
          <Skeleton h={52} shape="pill" />
          <Skeleton w={160} h={18} />
          <div className="rows2">{rows(8)}</div>
        </div>
        <Skeleton card h={560} shape="card" />
      </div>
    )
  }
  return (
    <div className="hb-col">
      <Skeleton h={52} shape="pill" />
      <Skeleton w={220} h={44} shape="pill" />
      <Skeleton w={140} h={18} />
      {rows(6)}
    </div>
  )
}
