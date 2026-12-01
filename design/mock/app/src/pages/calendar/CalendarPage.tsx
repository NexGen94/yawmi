/* التقويم (W8، م15 ومفتاحه): أسبوع وشهر وأجندة، والهجري (أم القرى) بجانب الميلادي بمفتاح.
   JTBD: حين أخطّط أسبوعي أريد عاداتي ومهامي وجلساتي في مكان واحد، بالتاريخين، حتى أعرف ما أمامي
   دون أن أشعر بحساب على ما فات.
   الشبكة بنمط WAI-ARIA grid: خلية واحدة في تسلسل Tab (roving tabindex)، والأسهم تتبع الاتجاه البصري
   لليمين-إلى-اليسار: السهم الأيمن إلى اليوم السابق (اليمين هو الأقدم)، والأيسر إلى اللاحق، والأعلى
   والأسفل أسبوعاً، وHome/End أول الصف وآخره، وPageUp/PageDown شهراً (أسبوعاً في عرض الأسبوع)،
   وEnter أو المسافة يحدّدان اليوم. لا لوم: «لم تُسجَّل» بحلقة فارغة محايدة لا حمراء، والمرجاني للمتأخر وحده.
   الدلالات بالشكل لا باللون وحده: ● منجزة · ○ لم تُسجَّل · ▬ راحة · ■ مهمة · ◆ جلسة · ◌ مجدولة. */
import { useEffect, useRef, useState } from 'react'
import { TODAY } from '@/data/mock'
import { useHabits } from '@/data/habits'
import { useRest } from '@/data/rest'
import { useStore } from '@/data/store'
import { useAllTasks } from '@/data/tasks'
import { hijriLong, hijriParts, hijriShort, hijriSpan, setShowHijri, useShowHijri } from '@/lib/hijri'
import { useLayout } from '@/mock/layout'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import { Button, Card, Chip, Hijri, Icon, IconButton, Kbd, Segmented, Skeleton, StateFrame, Switch, cx } from '@/ui'
import { MONTHS } from '@/ui/words'
import { RestDayDialog } from '../habits/RestDay'
import { WEEKDAY_FULL } from '../habits/hb-format'
import {
  SESSION_WORD, addDays, addMonths, daySentence, isEmptyDay, monthOf, monthWeeks, startOfWeek, summarize, weekDays,
  type CalView, type DaySummary, type Sources,
} from './model'
import './calendar.css'

const VIEWS: { id: CalView; label: string }[] = [{ id: 'week', label: 'أسبوع' }, { id: 'month', label: 'شهر' }, { id: 'agenda', label: 'أجندة' }]
const WEEKDAY_SHORT = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت']
const AGENDA_DAYS = 14
const isIso = (v?: string): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
const dayNum = (iso: string) => +iso.slice(8, 10)
const monthLabel = (iso: string) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`
const dayMonth = (iso: string) => `${dayNum(iso)} ${MONTHS[+iso.slice(5, 7) - 1]}`
const weekdayOf = (iso: string) => WEEKDAY_FULL[new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, dayNum(iso))).getUTCDay()]

/** One day's name for the screen reader: weekday, both dates, then what is there (no blame). */
function cellName(d: DaySummary, hijriOn: boolean): string {
  return `${weekdayOf(d.iso)} ${dayMonth(d.iso)}${hijriOn ? `، ${hijriLong(d.iso)}` : ''}${d.today ? '، اليوم' : ''}: ${daySentence(d)}`
}

function Marks({ d, counts }: { d: DaySummary; counts?: boolean }) {
  const items: { cls: string; n: number }[] = [
    { cls: 'done', n: d.done }, { cls: 'plan', n: d.planned }, { cls: 'miss', n: d.missed }, { cls: 'rest', n: d.rest },
    { cls: 'task', n: d.tasks.length }, { cls: 'sess', n: d.sessions.length },
  ]
  return (
    <span className="cal-marks" aria-hidden="true">
      {items.filter((m) => m.n > 0).map((m) => (
        <span key={m.cls} className="cal-mk"><i className={`cal-m ${m.cls}`} />{counts && <b className="n">{m.n}</b>}</span>
      ))}
    </span>
  )
}

export default function CalendarPage({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const hijriOn = useShowHijri()
  const hs = useHabits((s) => s)
  const today = useStore((s) => s.habitToday)
  const tasks = useAllTasks()
  const rest = useRest()
  const src: Sources = { hs, today, tasks, rest }
  const view: CalView = VIEWS.some((v) => v.id === query.view) ? (query.view as CalView) : layout === 'phone' ? 'week' : 'month'
  const focus = isIso(query.d) ? query.d : TODAY.iso
  const [restOpen, setRestOpen] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)
  const wantFocus = useRef(false)

  // after a key moved the day, the new cell takes the focus (roving tabindex)
  useEffect(() => {
    if (!wantFocus.current) return
    wantFocus.current = false
    gridRef.current?.querySelector<HTMLElement>(`[data-iso="${focus}"]`)?.focus()
  }, [focus, view])

  const go = (iso: string, fromKey = false) => { wantFocus.current = fromKey; setQuery({ d: iso === TODAY.iso ? undefined : iso }) }
  const step = (dir: 1 | -1) => go(view === 'month' ? addMonths(focus, dir) : addDays(focus, dir * (view === 'week' ? 7 : AGENDA_DAYS)))

  // the visible span: for the period label and the header's Hijri span
  const weeks = view === 'month' ? monthWeeks(focus) : []
  const days = view === 'week' ? weekDays(focus) : view === 'month' ? weeks.flat() : Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(focus, i))
  const first = view === 'month' ? `${monthOf(focus)}-01` : days[0]
  const last = view === 'month' ? addDays(addMonths(`${monthOf(focus)}-01`, 1), -1) : days[days.length - 1]
  const period = view === 'month' ? monthLabel(focus)
    : view === 'week' ? `${dayMonth(days[0])} – ${dayMonth(days[6])} ${days[6].slice(0, 4)}`
    : `من ${dayMonth(days[0])} إلى ${dayMonth(days[days.length - 1])}`
  const hijriPeriod = hijriSpan(first, last)
  const dayLine = `اليوم: ${weekdayOf(TODAY.iso)} ${dayMonth(TODAY.iso)}${hijriOn ? ` (${hijriShort(TODAY.iso)})` : ''}`
  const stepWord = view === 'month' ? 'الشهر' : view === 'week' ? 'الأسبوع' : 'الأيام'

  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const rtl = (e.currentTarget.closest('[dir]') as HTMLElement | null)?.dir !== 'ltr'
    let next: string | null = null
    switch (e.key) {
      // RTL: the right edge is the earlier day, so ArrowRight steps back and ArrowLeft steps forward
      case 'ArrowRight': next = addDays(focus, rtl ? -1 : 1); break
      case 'ArrowLeft': next = addDays(focus, rtl ? 1 : -1); break
      case 'ArrowUp': next = addDays(focus, -7); break
      case 'ArrowDown': next = addDays(focus, 7); break
      case 'Home': next = startOfWeek(focus); break
      case 'End': next = addDays(startOfWeek(focus), 6); break
      case 'PageUp': next = view === 'month' ? addMonths(focus, -1) : addDays(focus, -7); break
      case 'PageDown': next = view === 'month' ? addMonths(focus, 1) : addDays(focus, 7); break
      default: return
    }
    e.preventDefault()
    go(next, true)
  }

  const sum = (iso: string) => summarize(iso, src)
  const selected = sum(focus)
  const empty = days.every((iso) => isEmptyDay(sum(iso)))

  // a function, not a component: a component type made inside render would remount the cell and drop the focus
  const cell = (iso: string, tall?: boolean) => {
    const d = sum(iso)
    const out = view === 'month' && monthOf(iso) !== monthOf(focus)
    const hp = hijriOn ? hijriParts(iso) : null
    return (
      <div
        key={iso} role="gridcell" tabIndex={iso === focus ? 0 : -1} data-iso={iso}
        aria-selected={iso === focus} aria-current={d.today ? 'date' : undefined}
        aria-label={cellName(d, hijriOn)}
        className={cx('cal-cell', d.today && 'today', iso === focus && 'sel', out && 'out', d.restKind && 'rest-day', tall && 'tall')}
        onClick={() => go(iso)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(iso) } }}
      >
        <span className="cal-d" aria-hidden="true">
          <b className="n">{dayNum(iso)}</b>
          {hp && <small className={cx('cal-hj', hp.day === 1 && 'first')}>{hp.day}</small>}
        </span>
        <Marks d={d} counts={view === 'week'} />
        {tall && (
          <span className="cal-items" aria-hidden="true">
            {d.tasks.slice(0, 2).map((t) => <span key={t.id} className="cal-it task">{t.title}</span>)}
            {d.sessions.slice(0, 1).map((s) => <span key={s.id} className="cal-it sess">{SESSION_WORD[s.kind]} {s.minutes} د</span>)}
            {d.restKind && <span className="cal-it rest">يوم راحة</span>}
          </span>
        )}
      </div>
    )
  }

  const header = <PageHeader title="التقويم" meta={dayLine} />

  const bar = (
    <div className="cal-bar">
      <div className="cal-nav" role="group" aria-label="التنقل في التقويم">
        <IconButton icon="back" label={`${stepWord} السابق`} onClick={() => step(-1)} />
        <p className="cal-period" aria-live="polite">{period}{hijriOn && <small>{hijriPeriod}</small>}</p>
        <IconButton icon="chev" label={`${stepWord} التالي`} onClick={() => step(1)} />
      </div>
      <div className="cal-tools">
        <Segmented label="عرض التقويم" layout="fit" value={view} onChange={(id) => setQuery({ view: id })} options={VIEWS} />
        {/* the pill shows its state in words and a check, not by being greyed out */}
        <Chip on={focus === TODAY.iso} onClick={() => go(TODAY.iso)}>{focus === TODAY.iso && <Icon name="check" size="xs" />}اليوم</Chip>
        <div className="cal-sw"><Switch label="الهجري بجانب الميلادي" checked={hijriOn} onChange={setShowHijri} /></div>
      </div>
    </div>
  )

  const legend = (
    <ul className="cal-legend" aria-label="دليل الرموز">
      <li><i className="cal-m done" />منجزة</li>
      <li><i className="cal-m plan" />مجدولة</li>
      <li><i className="cal-m miss" />لم تُسجَّل</li>
      <li><i className="cal-m rest" />يوم راحة</li>
      <li><i className="cal-m task" />مهمة</li>
      <li><i className="cal-m sess" />جلسة</li>
      {hijriOn && <li><b className="cal-hj first">1</b>أول الشهر الهجري</li>}
    </ul>
  )

  const grid = view === 'agenda' ? (
    <Agenda days={days} sum={sum} />
  ) : (
    <div className="cal-gridwrap">
      <div ref={gridRef} role="grid" className="cal-grid" data-view={view} aria-label={view === 'month' ? `شهر ${monthLabel(focus)}` : `أسبوع ${period}`} aria-describedby="cal-keys" onKeyDown={onKey}>
        <div role="row" className="cal-row cal-head">
          {WEEKDAY_SHORT.map((n, i) => <div key={n} role="columnheader" className="cal-wd" aria-label={WEEKDAY_FULL[i]}>{n}</div>)}
        </div>
        {(view === 'month' ? weeks : [days]).map((w) => (
          <div role="row" className="cal-row" key={w[0]}>
            {w.map((iso) => cell(iso, view === 'week'))}
          </div>
        ))}
      </div>
      <p className="cal-sel" aria-live="polite"><b>{weekdayOf(focus)} {dayMonth(focus)}</b>{hijriOn && <> (<Hijri iso={focus} sep={false} />)</>}: {daySentence(selected)}</p>
      <p id="cal-keys" className="t-small cal-keys">الأسهم تنقلك بين الأيام، و<bdi><Kbd>PageUp</Kbd></bdi> و<bdi><Kbd>PageDown</Kbd></bdi> {view === 'month' ? 'بين الشهور' : 'بين الأسابيع'}، و<bdi><Kbd>Home</Kbd></bdi> و<bdi><Kbd>End</Kbd></bdi> أول الأسبوع وآخره.</p>
    </div>
  )

  const panel = view !== 'agenda' && (
    <Card className="cal-panel" aria-labelledby="cal-day-h">
      <div className="cal-ph">
        <h2 id="cal-day-h">{weekdayOf(focus)}، {dayMonth(focus)}<Hijri iso={focus} year /></h2>
        {selected.today && <span className="now-tag">اليوم</span>}
      </div>
      <DayDetail d={selected} onRest={() => setRestOpen(true)} />
    </Card>
  )

  const skeleton = (
    <div className="cal-col">
      <Skeleton h={52} shape="pill" />
      <Skeleton h={view === 'month' ? 380 : 190} shape="card" card />
      <Skeleton h={160} shape="card" card />
    </div>
  )

  return (
    <>
      {header}
      <StateFrame
        skeleton={skeleton}
        empty={{ icon: 'cal', title: 'لا شيء مجدول بعد', text: 'العادات والمهام والجلسات تظهر هنا يوماً بيوم، بالتاريخين. عادة صغيرة أو مهمة تكفي للبداية.', action: <div className="cal-empty-acts"><Button variant="primary" icon="plus" to="habits/first">ابدأ صغيراً</Button><Button variant="tonal" icon="tasks" to="tasks?new=1">مهمة جديدة</Button></div> }}
        errorText="تعذّر تحديث التقويم الآن. هذه آخر نسخة محفوظة."
        offlineText="التقويم يعرض ما على هذا الجهاز. المهام والتسجيلات الجديدة تُرسل عند عودة الاتصال."
        className="cal-col"
      >
        {bar}
        {legend}
        {empty && view !== 'agenda' && <p className="t-label cal-none">لا شيء في هذه الفترة. الأيام الفارغة طبيعية، ولا تعني تقصيراً.</p>}
        <div className={cx('cal-main', layout !== 'phone' && view !== 'agenda' && 'two')}>
          {grid}
          {panel}
        </div>
      </StateFrame>
      <RestDayDialog open={restOpen} onOpenChange={setRestOpen} from={focus < TODAY.iso ? TODAY.iso : focus} />
    </>
  )
}

/* ---------- the selected day ---------- */
const MARK_WORD = { done: 'منجزة', missed: 'لم تُسجَّل', rest: 'يوم راحة', planned: 'مجدولة' } as const
function DayDetail({ d, onRest }: { d: DaySummary; onRest: () => void }) {
  const hijriOn = useShowHijri()
  if (isEmptyDay(d)) {
    return (
      <div className="cal-quiet">
        <p className="t-label">لا شيء في هذا اليوم.{d.past ? '' : ' يوم فارغ لك.'}</p>
        {!d.past && <Button variant="quiet" size="m" icon="plus" to="tasks?new=1">مهمة لهذا اليوم</Button>}
      </div>
    )
  }
  return (
    <div className="cal-detail">
      {d.restKind && <p className="cal-restnote"><Icon name="leaf" size="s" />يوم راحة. لا يُحتسب شيء ضدّك.</p>}
      {d.habits.length > 0 && (
        <section aria-labelledby="cal-h-habits">
          <h3 id="cal-h-habits" className="cal-sh">العادات <span className="n">{d.habits.length}</span></h3>
          <ul className="cal-list">
            {d.habits.map(({ habit, mark }) => (
              <li key={habit.code}>
                <a href={`#habits/${habit.code}`} className="cal-li">
                  <i className={`cal-m ${mark === 'missed' ? 'miss' : mark === 'planned' ? 'plan' : mark === 'rest' ? 'rest' : 'done'}`} />
                  <span className="cal-li-t">{habit.title}</span>
                  <span className="cal-li-s">{MARK_WORD[mark]}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.tasks.length > 0 && (
        <section aria-labelledby="cal-h-tasks">
          <h3 id="cal-h-tasks" className="cal-sh">المهام المستحقة <span className="n">{d.tasks.length}</span></h3>
          <ul className="cal-list">
            {d.tasks.map((t) => (
              <li key={t.id}><a href={`#tasks?task=${t.id}`} className="cal-li"><i className="cal-m task" /><span className="cal-li-t">{t.title}</span><span className="cal-li-s">{t.done ? 'منجزة' : 'مستحقة'}</span></a></li>
            ))}
          </ul>
        </section>
      )}
      {d.sessions.length > 0 && (
        <section aria-labelledby="cal-h-sess">
          <h3 id="cal-h-sess" className="cal-sh">الجلسات <span className="n">{d.sessions.length}</span></h3>
          <ul className="cal-list">
            {d.sessions.map((s) => (
              <li key={s.id}><span className="cal-li"><i className="cal-m sess" /><span className="cal-li-t">{SESSION_WORD[s.kind]} · {s.minutes} دقيقة</span><span className="cal-li-s">{s.planned ? 'مخططة' : 'تمّت'}</span></span></li>
            ))}
          </ul>
        </section>
      )}
      <div className="cal-acts">
        {d.today && <Button variant="tonal" size="m" icon="sun" to="day">فتح اليوم</Button>}
        {!d.past && !d.restKind && <Button variant="quiet" size="m" icon="leaf" onClick={onRest}>يوم راحة لهذا اليوم</Button>}
      </div>
      {hijriOn && <p className="t-small cal-note">التاريخ الهجري بتقويم أم القرى: {hijriShort(d.iso)}.</p>}
    </div>
  )
}

/* ---------- the agenda: the next days, one section each ---------- */
function Agenda({ days, sum }: { days: string[]; sum: (iso: string) => DaySummary }) {
  return (
    <div className="cal-agenda">
      {days.map((iso) => {
        const d = sum(iso)
        const none = isEmptyDay(d)
        const tag = d.today ? 'اليوم' : d.iso === addDays(TODAY.iso, 1) ? 'غداً' : null
        return (
          <section key={iso} className={cx('cal-ag', none && 'none', d.today && 'today')} aria-labelledby={`cal-ag-${iso}`}>
            <h2 id={`cal-ag-${iso}`} className="cal-agh">
              <span className="cal-agd"><b className="n">{dayNum(iso)}</b><small>{MONTHS[+iso.slice(5, 7) - 1]}</small></span>
              <span className="cal-agw">{weekdayOf(iso)}<Hijri iso={iso} /></span>
              {tag && <span className="now-tag">{tag}</span>}
            </h2>
            {none ? <p className="t-small cal-agn">لا شيء</p> : (
              <ul className="cal-list">
                {d.restKind && <li><span className="cal-li"><i className="cal-m rest" /><span className="cal-li-t">يوم راحة</span><span className="cal-li-s">لا يُحتسب شيء ضدّك</span></span></li>}
                {d.habits.length > 0 && <li><a href={d.today ? '#day' : '#habits'} className="cal-li"><i className="cal-m done" /><span className="cal-li-t">{daySentence({ ...d, tasks: [], sessions: [] })}</span></a></li>}
                {d.tasks.map((t) => <li key={t.id}><a href={`#tasks?task=${t.id}`} className="cal-li"><i className="cal-m task" /><span className="cal-li-t">{t.title}</span><span className="cal-li-s">{t.done ? 'منجزة' : 'مستحقة'}</span></a></li>)}
                {d.sessions.map((s) => <li key={s.id}><span className="cal-li"><i className="cal-m sess" /><span className="cal-li-t">{SESSION_WORD[s.kind]} · {s.minutes} دقيقة</span><span className="cal-li-s">{s.planned ? 'مخططة' : 'تمّت'}</span></span></li>)}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
