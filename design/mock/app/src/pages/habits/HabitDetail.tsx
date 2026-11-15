/* تفاصيل العادة: «هل تقوى؟ وتسجيل اليوم» (02-ia §4). «اليوم» rises to the head of the page
   (01-discovery ع19): the check with its ONE primary, «+n», «تخطي اليوم» and «إجازة» in one card.
   Then the indicator and its dialog (?ind=open), the strength with a sentence that tells it apart
   from the indicator (ع18), the days of the week or the month (the board's week strip and calendar,
   for this habit), the last 8 periods, the total since the start with the streak and adherence,
   and the anchor and reminders.
   1440: today + days + periods | indicator, strength, totals, anchor. 390: one column, today first. */
import { useState, type ReactNode } from 'react'
import { WEEK_DAYS, WEEK_PROGRESS, type Habit, type HabitToday } from '@/data/mock'
import { useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  Badge, Button, CalendarLegend, Card, CardHeader, Code, Dial, Icon, IconButton, MonthCalendar, PillBars, Ring, Segmented,
  Skeleton, StatNumber, Stats, StateFrame, Trip, WeekStrip, Why, unitAfter,
} from '@/ui'
import { extraOf, findHabit, hbActions, todayOf, useHb } from './hb-store'
import {
  amount, dayLong, daysBetween, everyWord, groupTitle, lateNote, outcomeTitle, reminderLine, statusOf, type HabitStatus,
} from './hb-format'
import { IndicatorCard, IndicatorLayer } from './Indicator'
import './habits.css'

/** «كل يوم»، «كل يومين»، «3 مرات في الأسبوع» */
export function scheduleOf(h: Habit): string {
  const x = extraOf(h.code)
  if (x.everyN) return everyWord(x.everyN)
  return h.schedule
}

export default function HabitDetail({ params, query, setQuery }: PageProps) {
  const layout = useLayout()
  const { pageState } = useMock()
  const code = params.code
  const hbs = useHb((s) => s)
  const h = findHabit(code, hbs)
  const today = useStore((s) => s.habitToday)
  // «فارغة»: a habit with nothing logged yet, today included
  const t = pageState === 'empty' ? { state: 'due' as const, value: 0 } : todayOf(today, code)
  const indOpen = query.ind === 'open'
  const setInd = (o: boolean) => setQuery({ ind: o ? 'open' : undefined })

  if (!h) {
    return (
      <>
        <PageHeader title="تفاصيل العادة" back="habits" crumbs={[{ label: 'العادات', to: 'habits' }, { label: 'تفاصيل العادة' }]} />
        {/* while loading the code is not known yet (a skeleton); with an error or offline the last
            known answer shows under the banner that says it could not be checked now */}
        <Card>
          <StateFrame
            skeleton={<div style={{ display: 'grid', gap: 10 }}><Skeleton w={180} h={20} /><Skeleton h={14} /><Skeleton w={120} h={44} shape="pill" /></div>}
            errorText="تعذّر التحقق من هذا الرابط الآن."
            offlineText="بلا اتصال: لا يمكن التحقق من هذا الرابط الآن. العادات المحفوظة على هذا الجهاز في صفحتها."
            state={pageState === 'empty' ? 'normal' : undefined}
          >
            <div className="state-msg"><span className="tile t-hab"><Icon name="search" /></span><h2>لا توجد عادة بهذا الرمز</h2><p>ربما أُنشئت على جهاز آخر ولم تصل بعد، أو تغيّر رابطها.</p><Button variant="primary" icon="back" to="habits">العادات</Button></div>
          </StateFrame>
        </Card>
      </>
    )
  }

  const status = statusOf(h, t)
  const empty = pageState === 'empty'
  // ONE primary at most: «تأشير اليوم» while today can be logged. When today is done, archived or an
  // abstain day, nothing is the next step: «تعديل» stays secondary (06-review م-8)
  const header = (
    <PageHeader
      title={h.title}
      back="habits"
      crumbs={[{ label: 'العادات', to: 'habits' }, { label: h.title }]}
      meta={<>{groupTitle(h.group)} · {scheduleOf(h)}{h.outcome && <> · <Code>{h.outcome}</Code> {outcomeTitle(h.outcome)}</>}</>}
      actions={<Button variant="tonal" icon="edit" to={`habits/${h.code}/edit`} size={layout === 'phone' ? 'm' : undefined}>تعديل</Button>}
    />
  )
  const errorText = 'تعذّر تحديث أرقام العادة الآن. هذه آخر نسخة محفوظة، والتسجيل يعمل.'
  const offlineText = 'التسجيل يُحفظ على هذا الجهاز ويُرسل عند عودة الاتصال. وتخصيص المؤشر ينتظر الاتصال.'
  const todayCard = <TodayCard h={h} t={t} status={status} />
  const ind = <IndicatorCard h={h} t={t} onCustomize={() => setInd(true)} />
  const strength = <StrengthCard h={h} />
  const days = <DaysCard h={h} t={t} />
  const periods = <PeriodsCard h={h} t={t} />
  const totals = <TotalsCard h={h} t={t} />
  const anchor = <AnchorCard h={h} onAdd={() => setInd(true)} />
  const layer = <IndicatorLayer h={h} open={indOpen} onOpenChange={setInd} />
  const emptyCard = (
    <Card>
      <StateFrame state="empty" skeleton={null} empty={{ icon: 'chart', hue: h.hue, title: 'لا تسجيل بعد', text: 'المؤشر ودرجة القوة والأيام والتكرارات تظهر هنا مع أول تسجيل. والتسجيل من بطاقة «اليوم».' }}>{null}</StateFrame>
    </Card>
  )

  if (layout === 'desk') {
    return (
      <>
        {header}
        <StateFrame skeleton={<DetailSkeleton desk />} errorText={errorText} offlineText={offlineText}>
          <div className="hb-dgrid">
            <div className="hb-side">{todayCard}{empty ? emptyCard : <>{days}{periods}</>}</div>
            <div className="hb-side">{!empty && <>{ind}{strength}{totals}</>}{anchor}</div>
          </div>
        </StateFrame>
        {layer}
      </>
    )
  }
  if (layout === 'tablet') {
    return (
      <>
        {header}
        <StateFrame skeleton={<DetailSkeleton desk />} errorText={errorText} offlineText={offlineText}>
          {todayCard}
          {empty ? <div className="hb-tgrid">{emptyCard}{anchor}</div> : <div className="hb-tgrid">{ind}{strength}{days}{totals}{periods}{anchor}</div>}
        </StateFrame>
        {layer}
      </>
    )
  }
  return (
    <>
      {header}
      <StateFrame skeleton={<DetailSkeleton />} errorText={errorText} offlineText={offlineText} className="hb-col">
        {todayCard}
        {empty ? emptyCard : <>{ind}{strength}{days}{totals}{periods}</>}
        {anchor}
      </StateFrame>
      {layer}
    </>
  )
}

/* ---------- اليوم ---------- */
function progressOf(h: Habit, t: HabitToday): { pct: number | null; figure: string; caption: string } {
  const done = t.state === 'done' || t.state === 'pending'
  if (h.kind === 'abstain') return { pct: t.slipped ? 0 : 100, figure: t.slipped ? 'انزلاق' : 'نظيف', caption: `${extraOf(h.code).total} يوماً نظيفاً` }
  if (h.period === 'week') {
    const n = (WEEK_PROGRESS[h.code] ?? 0) + (done ? 1 : 0)
    return { pct: (n / h.target) * 100, figure: `${n}/${h.target}`, caption: 'هذا الأسبوع' }
  }
  if (h.kind === 'boolean') return { pct: done ? 100 : 0, figure: done ? '1/1' : '0/1', caption: 'اليوم' }
  const v = done ? Math.max(t.value, h.target) : t.value
  return { pct: (v / h.target) * 100, figure: `${v}/${h.target}`, caption: h.unit }
}

const STATE_BADGE: Partial<Record<HabitStatus, ReactNode>> = {
  done: <Badge hue="hab" tone="hue">تحقق هدف الفترة</Badge>,
  late: <Badge tone="late">متأخرة</Badge>,
  archived: <Badge>مؤرشفة</Badge>,
}

function TodayCard({ h, t, status }: { h: Habit; t: HabitToday; status: HabitStatus }) {
  const p = progressOf(h, t)
  const done = t.state === 'done' || t.state === 'pending'
  const abstain = h.kind === 'abstain'
  const due = t.state === 'due'
  let stateLine: ReactNode
  if (h.archived) stateLine = 'مؤرشفة منذ 7 نوفمبر، فلا تُسجَّل.'
  else if (t.state === 'pending') stateLine = <span className="hb-sync"><Icon name="cloud" size="xs" />سُجّلت على هذا الجهاز، بانتظار الإرسال</span>
  else if (done && abstain) stateLine = 'سُجّل انزلاق اليوم، وتبدأ الأيام النظيفة من الغد.'
  else if (done) stateLine = `سُجّلت ${t.at === 'الآن' ? 'الآن' : `الساعة ${t.at}`}`
  else if (t.state === 'skipped') stateLine = 'تُخطّيت اليوم، ولا تُحسب فائتة.'
  else if (t.state === 'vacation') stateLine = 'إجازة اليوم: لا تُحسب، والسلسلة باقية.'
  else if (abstain) stateLine = 'نظيف حتى الآن. يُسجَّل الانزلاق إن حدث.'
  else if (status === 'late') stateLine = <span className="late-t">{lateNote(h, t)}</span>
  else stateLine = h.period === 'week' ? `مستحقة هذا الأسبوع: بقي ${amount(h.target - (WEEK_PROGRESS[h.code] ?? 0), 'جلسة')}` : 'مستحقة اليوم'

  let actionsRow: ReactNode
  if (h.archived) {
    actionsRow = <><Button variant="tonal" icon="check" disabled>تأشير اليوم</Button><Why>العادة مؤرشفة، فالتسجيل والتخطي والإجازة معطّلة.</Why></>
  } else if (abstain) {
    actionsRow = t.slipped
      ? <Button variant="quiet" icon="undo" onClick={() => hbActions.untick(h.code)}>إلغاء الانزلاق</Button>
      : <Button variant="tonal" icon="x" onClick={() => hbActions.slip(h.code)}>تسجيل انزلاق</Button>
  } else if (done) {
    actionsRow = <Button variant="quiet" icon="undo" onClick={() => hbActions.untick(h.code)}>إلغاء التسجيل</Button>
  } else if (!due) {
    actionsRow = <Button variant="quiet" icon="undo" onClick={() => hbActions.unskip(h.code)}>{t.state === 'vacation' ? 'إلغاء الإجازة' : 'إلغاء التخطي'}</Button>
  } else {
    actionsRow = (
      <>
        <Button variant="primary" icon="check" onClick={() => hbActions.tick(h.code)}>تأشير اليوم</Button>
        {h.step && (h.kind === 'count' || h.kind === 'duration') && (
          <Button variant="tonal" onClick={() => hbActions.step(h.code)} aria-label={`إضافة ${amount(h.step, h.unit)}`}><span className="ltr n">+{h.step}</span>{unitAfter(h.step, h.unit)}</Button>
        )}
        <Button variant="quiet" onClick={() => hbActions.skip(h.code)}>تخطي اليوم</Button>
        <Button variant="quiet" onClick={() => hbActions.vacation(h.code)}>إجازة</Button>
      </>
    )
  }

  const x = extraOf(h.code)
  return (
    <Card hue={h.hue} className="hb-today" aria-labelledby="hb-today-h">
      <div className="hb-today-in">
        <div role="img" aria-label={`اليوم: ${p.figure} ${p.caption}`} className="hb-today-ring">
          <Ring value={p.pct} hue={h.hue} size={112}>
            <span className="n">{p.figure}</span>
            <span className="cap">{p.caption}</span>
          </Ring>
        </div>
        <div className="hb-today-txt">
          <div className="hb-today-h">
            <h2 id="hb-today-h" className="hb-h">اليوم</h2>
            {STATE_BADGE[status]}
          </div>
          <p className="hb-today-state">{stateLine}</p>
          {h.identity && <p className="hb-identity"><Icon name="user" size="xs" />{h.identity}</p>}
          {!h.identity && x.challenge && <p className="t-small">{`تحدٍّ: ${x.challenge.achieved} من ${amount(x.challenge.total, 'يوم')} · بقي ${amount(x.challenge.remaining, 'يوم')}`}</p>}
        </div>
      </div>
      <div className="hb-today-acts">{actionsRow}</div>
    </Card>
  )
}

/* ---------- درجة القوة ---------- */
function StrengthCard({ h }: { h: Habit }) {
  const x = extraOf(h.code)
  return (
    <Card aria-labelledby="hb-str-h">
      <CardHeader icon="flame" hue="moo" title="درجة القوة" sub="تقدير من آخر 14 يوماً" level={2} id="hb-str-h" />
      <div className="dialwrap">
        <Trip column items={[{ label: 'السلسلة الحالية', value: h.streak }, { label: 'الأطول', value: h.bestStreak }, { label: 'الالتزام', value: x.adherence == null ? '—' : `${x.adherence}%` }]} />
        <Dial value={h.strength} label={`درجة القوة ${h.strength} من 100، تقدير`} />
      </div>
      <p className="t-small hb-explain">لا تُصفَّر: يوم فائت يخفضها قليلاً ولا يمحو ما بُني. وتختلف عن المؤشر لأنها تقيس الثبات على أيام كثيرة، لا إنجاز فترة واحدة.</p>
    </Card>
  )
}

/* ---------- الأيام: الأسبوع أو الشهر لهذه العادة ---------- */
const PCT: Record<string, number> = { '1': 100, p: 100, '0': 0, '-': 0, s: 0, t: 0 }
function marksOf(h: Habit, t: HabitToday): number[] {
  // 1–8 Nov from the strength (deterministic), 9–14 from the week string, 15 from today
  const out: number[] = []
  for (let d = 1; d <= 8; d++) out.push((d * 7 + h.strength) % 100 < h.strength ? 2 : (d + h.streak) % 3 === 0 ? 1 : 0)
  for (let i = 0; i < 6; i++) out.push(h.week[i] === '1' ? 2 : h.week[i] === 'p' ? 2 : h.week[i] === '-' ? -1 : 0)
  out.push(t.state === 'done' || t.state === 'pending' ? 2 : t.value > 0 ? 1 : 0)
  return out
}
/** The calendar's words for one habit (the shared calendar speaks of «all habits» by default). */
const ONE_HABIT_WORDS = { full: 'منجزة', part: 'جزء من الهدف', none: 'لم تُنجز', off: 'غير مجدولة', pending: 'لم تُسجَّل بعد' }
function DaysCard({ h, t }: { h: Habit; t: HabitToday }) {
  const [view, setView] = useState<'week' | 'month'>('week')
  const [day, setDay] = useState<number | undefined>()
  const done = t.state === 'done' || t.state === 'pending'
  // an abstain habit has no target to divide by: its day is «نظيف» or «انزلاق» (it spoke «NaN% منجز»: م-6)
  const abstain = h.kind === 'abstain'
  const todayPct = abstain ? (t.slipped ? 0 : 100) : done ? 100 : h.kind === 'boolean' || h.period === 'week' || !h.target ? 0 : Math.round((t.value / h.target) * 100)
  const days = WEEK_DAYS.map((d, i) => {
    const pct = i === 6 ? todayPct : PCT[h.week[i]] ?? 0
    return { ...d, pct, today: i === 6, word: abstain ? (i === 6 ? (t.slipped ? 'انزلاق اليوم' : 'نظيف حتى الآن') : pct >= 100 ? 'نظيف' : 'انزلاق') : undefined }
  })
  const marks = marksOf(h, t)
  const weekly = h.period === 'week'
  return (
    <Card hue={h.hue} className="hb-ov" aria-labelledby="hb-days-h">
      <div className="hb-ov-top">
        <h2 id="hb-days-h" className="hb-h">الأيام</h2>
        <Segmented label="مدة الأيام" layout="fit" value={view} onChange={(v) => setView(v as 'week' | 'month')} options={[{ id: 'week', label: 'الأسبوع' }, { id: 'month', label: 'الشهر' }]} />
      </div>
      {view === 'week' ? (
        <>
          <WeekStrip days={days} hue={h.hue} />
          <p className="t-small">{weekly ? 'العادة الأسبوعية يُحكم عليها بأسبوعها كله لا بأيامه، فاليوم بلا تسجيل ليس تفويتاً.' : 'الحلقة حول اليوم تمتلئ بقدر ما سُجّل. اليوم يبقى فارغاً حتى يُسجَّل.'}</p>
        </>
      ) : (
        <>
          <div className="cal-h hb-nav">
            <IconButton icon="back" label="الشهر السابق" disabled />
            <h3>نوفمبر 2026</h3>
            <IconButton icon="chev" label="الشهر التالي" disabled />
          </div>
          <MonthCalendar marks={marks} hue={h.hue} selected={day} onSelect={(d) => setDay(d === day ? undefined : d)} words={ONE_HABIT_WORDS} />
          <CalendarLegend hue={h.hue} words={ONE_HABIT_WORDS} />
          <p className="t-label hb-dayline" aria-live="polite">
            {day ? `${day} نوفمبر: ${marks[day - 1] === 2 ? ONE_HABIT_WORDS.full : marks[day - 1] === 1 ? ONE_HABIT_WORDS.part : marks[day - 1] === -1 ? ONE_HABIT_WORDS.off : day === 15 ? ONE_HABIT_WORDS.pending : ONE_HABIT_WORDS.none}.` : 'الدورة بدأت 31 أكتوبر. يُختار يوم لمعرفة حاله.'}
          </p>
          {weekly && (
            <ul className="hb-periods" aria-label="نتيجة كل أسبوع">
              <li><span>الأسبوع 1 · 1 إلى 7 نوفمبر</span><Badge>تحقق</Badge></li>
              <li><span>الأسبوع 2 · 8 إلى 14 نوفمبر</span><Badge tone="late">لم يتحقق</Badge></li>
              <li><span>الأسبوع 3 · من 15 نوفمبر</span><Badge>جارٍ</Badge></li>
            </ul>
          )}
        </>
      )}
    </Card>
  )
}

/* ---------- آخر 8 فترات ---------- */
function PeriodsCard({ h, t }: { h: Habit; t: HabitToday }) {
  const x = extraOf(h.code)
  const weekly = h.period === 'week'
  const done = t.state === 'done' || t.state === 'pending'
  const todayPct = done ? 100 : h.kind === 'boolean' || h.kind === 'abstain' ? 0 : Math.round((t.value / h.target) * 100)
  const pcts = weekly ? [100, 33, Math.round((((WEEK_PROGRESS[h.code] ?? 0) + (done ? 1 : 0)) / h.target) * 100)] : x.last8.length ? [...x.last8.slice(0, 7), h.kind === 'abstain' ? (t.slipped ? 0 : 100) : todayPct] : []
  const shown: (number | null)[] = weekly ? [null, null, null, null, null, ...pcts.map((v) => v / 20)] : pcts.length ? pcts.map((v) => v / 20) : Array(8).fill(null)
  const labels = weekly ? ['', '', '', '', '', 'الأول', 'الثاني', 'الحالي'] : ['8', '9', '10', '11', '12', '13', '14', 'اليوم']
  return (
    <Card hue={h.hue} aria-labelledby="hb-per-h">
      <CardHeader title={weekly ? 'آخر الأسابيع' : 'آخر 8 أيام'} sub="نسبة إنجاز كل فترة · الأقدم يميناً" level={2} id="hb-per-h" />
      <PillBars values={shown} labels={labels} hue={h.hue} max={5} unit={20} spoken={`نسبة إنجاز ${weekly ? 'الأسابيع' : 'آخر 8 أيام'}، من الأقدم: ${pcts.join('، ')} بالمئة`} />
    </Card>
  )
}

/* ---------- التكرارات والتقدّم ---------- */
function TotalsCard({ h, t }: { h: Habit; t: HabitToday }) {
  const x = extraOf(h.code)
  const abstain = h.kind === 'abstain'
  const unitWord = abstain || h.kind === 'boolean' ? 'يوم' : h.period === 'week' ? 'جلسة' : h.unit
  const done = t.state === 'done' || t.state === 'pending'
  const total = x.total + (done && !abstain ? (h.kind === 'boolean' ? 1 : Math.max(t.value, h.target)) : 0)
  const totalWord = unitAfter(total, unitWord)
  const since = dayLong(x.startIso)
  const ended = x.endIso && (daysBetween(x.endIso, '2026-11-15') ?? -1) > 0
  return (
    <Card aria-labelledby="hb-tot-h">
      <CardHeader icon="star" hue="hab" title={abstain ? 'أيام نظيفة' : 'إجمالي التكرارات'} sub={`منذ ${since}`} level={2} id="hb-tot-h" />
      <Stats cols={2}>
        {/* the captions name the measure (definite), they do not count it, so they agree with any number */}
        {/* no count-up here: the unit agrees with the final number, not with the numbers on the way */}
        <StatNumber value={total} animate={false} unit={total > 2 ? ` ${totalWord}` : undefined} label={abstain ? 'مجموع الأيام بلا انزلاق' : 'كل تكرار صوت للعادة'} hue={h.hue} />
        <StatNumber value={h.streak} label={h.period === 'week' ? 'السلسلة بالأسابيع' : 'السلسلة بالأيام'} hue="moo" />
      </Stats>
      <dl className="hb-facts">
        <div><dt>{abstain ? 'اليوم' : h.period === 'week' ? 'هذا الأسبوع' : 'اليوم'}</dt><dd>{abstain ? (t.slipped ? 'انزلاق مسجَّل' : 'نظيف حتى الآن') : h.period === 'week' ? `${(WEEK_PROGRESS[h.code] ?? 0) + (done ? 1 : 0)} من ${amount(h.target, 'جلسة')}` : h.kind === 'boolean' ? (done ? 'منجزة' : 'لم تُسجَّل بعد') : `${done ? Math.max(t.value, h.target) : t.value} من ${amount(h.target, h.unit)}`}</dd></div>
        {x.adherence != null && <div><dt>الالتزام في الدورة</dt><dd>{x.adherence}%</dd></div>}
        {x.challenge && <div><dt>التحدّي</dt><dd>{`${x.challenge.achieved} من ${amount(x.challenge.total, 'يوم')} · بقي ${amount(x.challenge.remaining, 'يوم')}`}</dd></div>}
        <div><dt>المدة</dt><dd>{x.endIso ? `${ended ? 'انتهت' : 'تنتهي'} في ${dayLong(x.endIso)}` : 'مستمرة بلا نهاية'}</dd></div>
      </dl>
    </Card>
  )
}

/* ---------- المرسى والتذكيرات ---------- */
function AnchorCard({ h, onAdd }: { h: Habit; onAdd: () => void }) {
  const x = extraOf(h.code)
  return (
    <Card aria-labelledby="hb-anc-h">
      <CardHeader icon="bell" hue="foc" title="المرسى والتذكيرات" level={2} id="hb-anc-h" />
      <div className="list-row hb-anchor">
        <span className="tile t-ink"><Icon name="clock" /></span>
        <span className="grow"><b>{groupTitle(h.group)}</b><span className="t-small" style={{ display: 'block' }}>المجموعة التي تظهر فيها العادة</span></span>
      </div>
      {x.reminders.length === 0 ? (
        <div className="hb-norem">
          <p className="t-label">لا تذكيرات.</p>
          {!h.archived && <Button variant="quiet" icon="plus" onClick={onAdd}>إضافة تذكير</Button>}
        </div>
      ) : (
        <ul className="hb-remlist">
          {x.reminders.map((r) => <li key={`${r.time}-${r.days.join()}`}><Icon name="bell" size="xs" /><span>{reminderLine(r)}</span></li>)}
        </ul>
      )}
    </Card>
  )
}

function DetailSkeleton({ desk }: { desk?: boolean }) {
  if (desk) {
    return (
      <div className="hb-dgrid">
        <div className="hb-side"><Skeleton card h={200} shape="card" /><Skeleton card h={260} shape="card" /></div>
        <div className="hb-side"><Skeleton card h={280} shape="card" /><Skeleton card h={220} shape="card" /></div>
      </div>
    )
  }
  return (
    <div className="hb-col">
      <Skeleton card h={220} shape="card" />
      <Skeleton card h={260} shape="card" />
      <Skeleton card h={200} shape="card" />
    </div>
  )
}
