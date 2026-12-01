/* تفاصيل العادة: «هل تقوى؟ وتسجيل اليوم» (02-ia §4). «اليوم» rises to the head of the page
   (01-discovery ع19): the check with its ONE primary, «+n», «تخطي اليوم» and «إجازة» in one card.
   Then the indicator and its dialog (?ind=open), the strength with a sentence that tells it apart
   from the indicator (ع18), the days of the week or the month (the board's week strip and calendar,
   for this habit), the last 8 periods, the total since the start with the streak and adherence,
   and the anchor and reminders.
   (Task 5, N2) Three new cards: «السجل» (every day with its note, back-fill of the last 7 days),
   «الأنماط» (7 days · 30 days · the cycle, the weekdays) and «الخطة» (which absorbs «المرسى
   والتذكيرات»: target, schedule, cue, reminders, the linked goal, the dates); «آخر الفترات» gains
   days/weeks/months with the average value and a target line, the totals their counts, «اليوم» a note.
   1440: today + days + periods + log | indicator, strength, patterns, totals, plan. 768: today then a
   2-column grid. 390: today, then three tabs نظرة · السجل · الخطة (?tab=). Layers: ?entry=pick|today|<day>
   (the entry sheet), ?goal=pick (the goal picker), ?ind=open (the indicator). */
import { withHijri } from '@/lib/hijri'
import { useState, type ReactNode } from 'react'
import { TODAY, WEEK_DAYS, WEEK_PROGRESS, type Habit, type HabitToday } from '@/data/mock'
import { bestStreakOf, entryOn, monthMarks, streakOf, todayEntry, useHabits, type HabitsState } from '@/data/habits'
import { useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  Badge, Button, CalendarLegend, Card, CardHeader, Code, Dial, Icon, IconButton, MonthCalendar, Ring, Segmented,
  Skeleton, StatNumber, Stats, StateFrame, Trip, WeekStrip, Why, unitAfter,
} from '@/ui'
import { extraOf, findHabit, hbActions, todayOf, useHb } from './hb-store'
import { amount, dayLong, everyWord, groupTitle, lateNote, statusOf, type HabitStatus } from './hb-format'
import { IndicatorCard, IndicatorLayer } from './Indicator'
import { EntryLayer, LogCard, stateWord } from './detail-log'
import { GoalLayer, PlanCard } from './detail-plan'
import { PatternsCard, PeriodsCard } from './detail-patterns'
import { YearGrid } from './YearGrid'
import { allCounts, windowStats } from './detail-model'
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
  const hs = useHabits((s) => s)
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
      meta={<>{groupTitle(h.group)} · {scheduleOf(h)}{h.outcome && <> · <Code>{h.outcome}</Code></>}</>}
      actions={<Button variant="tonal" icon="edit" to={`habits/${h.code}/edit`} size={layout === 'phone' ? 'm' : undefined}>تعديل</Button>}
    />
  )
  const errorText = 'تعذّر تحديث أرقام العادة الآن. هذه آخر نسخة محفوظة، والتسجيل يعمل.'
  const offlineText = 'التسجيل يُحفظ على هذا الجهاز ويُرسل عند عودة الاتصال. وتخصيص المؤشر وتعديل السجل وتغيير الهدف تنتظر الاتصال.'
  const offline = pageState === 'offline'
  // the live today row (a created habit has none yet): the log, the rates and the periods read it
  const tLive = empty ? undefined : today[code]
  const openEntry = (which: string) => setQuery({ entry: which })
  const todayCard = <TodayCard h={h} t={t} status={status} note={empty ? undefined : todayEntry(h.code, tLive, hs)?.note} onNote={() => openEntry('today')} />
  const ind = <IndicatorCard h={h} t={t} onCustomize={() => setInd(true)} />
  const strength = <StrengthCard h={h} s={hs} t={t} />
  const days = <DaysCard h={h} t={t} s={hs} />
  const year = <YearGrid h={h} s={hs} t={t} />
  const patterns = <PatternsCard h={h} t={tLive} s={hs} />
  const periods = <PeriodsCard h={h} t={tLive} s={hs} />
  const totals = <TotalsCard h={h} t={t} s={hs} />
  const log = <LogCard h={h} t={tLive} s={hs} offline={offline} empty={empty} onAdd={() => openEntry('pick')} onEdit={(iso) => openEntry(iso === TODAY.iso ? 'today' : iso)} />
  const plan = <PlanCard h={h} offline={offline} onAddReminder={() => setInd(true)} onChangeGoal={() => setQuery({ goal: 'pick' })} />
  const layer = (
    <>
      <IndicatorLayer h={h} open={indOpen} onOpenChange={setInd} />
      <EntryLayer h={h} t={tLive} s={hs} which={!h.archived && query.entry && /^(pick|today|\d{4}-\d{2}-\d{2})$/.test(query.entry) ? query.entry : null} offline={offline} onClose={() => setQuery({ entry: undefined })} />
      <GoalLayer h={h} open={query.goal === 'pick' && !h.archived && !offline} onClose={() => setQuery({ goal: undefined })} />
    </>
  )
  const emptyCard = (
    <Card>
      <StateFrame state="empty" skeleton={null} empty={{ icon: 'chart', hue: h.hue, title: 'لا تسجيل بعد', text: 'المؤشر ودرجة القوة والأيام والأنماط والتكرارات تظهر هنا مع أول تسجيل. والتسجيل من بطاقة «اليوم».' }}>{null}</StateFrame>
    </Card>
  )

  if (layout === 'desk') {
    return (
      <>
        {header}
        <StateFrame skeleton={<DetailSkeleton desk />} errorText={errorText} offlineText={offlineText}>
          <div className="hb-dgrid">
            <div className="hb-side">{todayCard}{empty ? emptyCard : <>{days}{year}{periods}</>}{log}</div>
            <div className="hb-side">{!empty && <>{ind}{strength}{patterns}{totals}</>}{plan}</div>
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
          {empty ? <div className="hb-tgrid">{emptyCard}{plan}{log}</div> : <div className="hb-tgrid">{ind}{strength}{days}{year}{patterns}{periods}{totals}{log}{plan}</div>}
        </StateFrame>
        {layer}
      </>
    )
  }
  // 390: three tabs under «اليوم» (research §3.1), the tab in the URL (02-ia §2.6)
  const tab = query.tab === 'log' || query.tab === 'plan' ? query.tab : 'overview'
  return (
    <>
      {header}
      <StateFrame skeleton={<DetailSkeleton />} errorText={errorText} offlineText={offlineText} className="hb-col">
        {todayCard}
        <Segmented
          label="أقسام العادة"
          className="hb-tabs"
          value={tab}
          onChange={(v) => setQuery({ tab: v === 'overview' ? undefined : v })}
          options={[{ id: 'overview', label: 'نظرة' }, { id: 'log', label: 'السجل' }, { id: 'plan', label: 'الخطة' }]}
        />
        {/* the panel is named after the chosen segment (the shared Segmented is a group of toggles) */}
        <section className="hb-tabpanel" aria-label={TAB_WORD[tab]}>
          {tab === 'log' ? log : tab === 'plan' ? plan : empty ? emptyCard : <>{ind}{strength}{days}{year}{patterns}{periods}{totals}</>}
        </section>
      </StateFrame>
      {layer}
    </>
  )
}

const TAB_WORD = { overview: 'نظرة', log: 'السجل', plan: 'الخطة' } as const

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
  late: <Badge tone="late">قيد الاستحقاق</Badge>,
  archived: <Badge>مؤرشفة</Badge>,
}

function TodayCard({ h, t, status, note, onNote }: { h: Habit; t: HabitToday; status: HabitStatus; note?: string; onNote: () => void }) {
  const p = progressOf(h, t)
  const done = t.state === 'done' || t.state === 'pending'
  const abstain = h.kind === 'abstain'
  const due = t.state === 'due'
  let stateLine: ReactNode
  if (h.archived) stateLine = withHijri('مؤرشفة منذ 7 نوفمبر، فلا تُسجَّل.')
  else if (t.state === 'pending') stateLine = <span className="hb-sync"><Icon name="cloud" size="xs" />سُجّلت على هذا الجهاز، بانتظار الإرسال</span>
  else if (done && abstain) stateLine = 'سُجّل انزلاق اليوم، وتبدأ الأيام النظيفة من الغد.'
  else if (done) stateLine = `سُجّلت ${t.at === 'الآن' ? 'الآن' : `الساعة ${t.at}`}`
  else if (t.state === 'skipped') stateLine = 'متخطاة اليوم، ولا تُحسب فائتة.'
  else if (t.state === 'vacation') stateLine = 'يوم راحة اليوم: لا تُحسب، والسلسلة باقية.'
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
    actionsRow = <Button variant="quiet" icon="undo" onClick={() => hbActions.unskip(h.code)}>{t.state === 'vacation' ? 'إلغاء يوم الراحة' : 'إلغاء التخطي'}</Button>
  } else {
    actionsRow = (
      <>
        <Button variant="primary" icon="check" onClick={() => hbActions.tick(h.code)}>تأشير اليوم</Button>
        {h.step && (h.kind === 'count' || h.kind === 'duration') && (
          <Button variant="tonal" onClick={() => hbActions.step(h.code)} aria-label={`إضافة ${amount(h.step, h.unit)}`}><span className="ltr n">+{h.step}</span>{unitAfter(h.step, h.unit)}</Button>
        )}
        <Button variant="quiet" onClick={() => hbActions.skip(h.code)}>تخطي اليوم</Button>
        <Button variant="quiet" onClick={() => hbActions.vacation(h.code)}>يوم راحة</Button>
      </>
    )
  }
  // a quiet «إضافة ملاحظة» beside the actions opens the entry sheet for today (never a second primary)
  const noteBtn = !h.archived && (
    <Button variant="quiet" icon="note" onClick={onNote}>{note ? 'تعديل الملاحظة' : 'إضافة ملاحظة'}</Button>
  )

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
          {note && <p className="hb-today-note"><Icon name="note" size="xs" /><span><span className="sr">ملاحظة اليوم: </span>{note}</span></p>}
        </div>
      </div>
      <div className="hb-today-acts">{actionsRow}{noteBtn}</div>
    </Card>
  )
}

/* ---------- درجة القوة ---------- */
function StrengthCard({ h, s, t }: { h: Habit; s: HabitsState; t: HabitToday }) {
  // the slips of the cycle, today's included: the same function as «الأنماط › الدورة»
  const x = extraOf(h.code)
  // one streak rule everywhere (contract §12.2): today counts once it is done
  const streak = streakOf(h, s, t)
  return (
    <Card aria-labelledby="hb-str-h">
      <CardHeader icon="flame" hue="moo" title="درجة القوة" sub="تقدير من آخر 14 يوماً" level={2} id="hb-str-h" />
      <div className="dialwrap">
        {/* an abstain habit counts clean days and slips, never a %: the slips of the cycle here */}
        <Trip column items={[{ label: 'السلسلة الحالية', value: streak }, { label: 'الأطول', value: Math.max(streak, bestStreakOf(h, s, t)) }, h.kind === 'abstain' ? { label: 'انزلاقات الدورة', value: windowStats(h, 'cycle', s, t).counts.slip } : { label: 'الالتزام', value: x.adherence == null ? '—' : `${x.adherence}%` }]} />
        <Dial value={h.strength} label={`درجة القوة ${h.strength} من 100، تقدير`} />
      </div>
      <p className="t-small hb-explain">لا تُصفَّر: يوم فائت يخفضها قليلاً ولا يمحو ما بُني. وتختلف عن المؤشر لأنها تقيس الثبات على أيام كثيرة، لا إنجاز فترة واحدة.</p>
    </Card>
  )
}

/* ---------- الأيام: الأسبوع أو الشهر لهذه العادة ---------- */
/** November so far from the log (1–14), then today from the store (2 done · 1 part · 0 not yet). */
function marksOf(h: Habit, t: HabitToday, s: HabitsState): number[] {
  const out = monthMarks(h.code, 2026, 11, s)
  out.push(t.state === 'done' || t.state === 'pending' ? 2 : t.value > 0 ? 1 : 0)
  return out
}
/** The calendar's words for one habit (the shared calendar speaks of «all habits» by default). */
const ONE_HABIT_WORDS = { full: 'منجزة', part: 'جزء من الهدف', none: 'لم تُنجز', off: 'غير مجدولة', pending: 'لم تُسجَّل بعد' }
function DaysCard({ h, t, s }: { h: Habit; t: HabitToday; s: HabitsState }) {
  const [view, setView] = useState<'week' | 'month'>('week')
  const [day, setDay] = useState<number | undefined>()
  const done = t.state === 'done' || t.state === 'pending'
  // an abstain habit has no target to divide by: its day is «نظيف» or «انزلاق» (it spoke «NaN% منجز»: م-6)
  const abstain = h.kind === 'abstain'
  const todayPct = abstain ? (t.slipped ? 0 : 100) : done ? 100 : h.kind === 'boolean' || h.period === 'week' || !h.target ? 0 : Math.round((t.value / h.target) * 100)
  // the past six days are read from the log, so a back-filled day shows here at once
  const days = WEEK_DAYS.map((d, i) => {
    const e = i < 6 ? entryOn(h.code, d.iso, s) : undefined
    const pct = i === 6 ? todayPct : !e ? 0 : e.state === 'done' ? 100 : e.state === 'partial' && h.target ? Math.round(((e.value ?? 0) / h.target) * 100) : abstain && e.state !== 'slip' ? 100 : 0
    const word = abstain ? (i === 6 ? (t.slipped ? 'انزلاق اليوم' : 'نظيف حتى الآن') : pct >= 100 ? 'نظيف' : 'انزلاق') : e && e.state !== 'done' && e.state !== 'partial' ? stateWord(h, e.state) : undefined
    return { ...d, pct, today: i === 6, word }
  })
  const marks = marksOf(h, t, s)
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

/* ---------- التكرارات والتقدّم ---------- */
function TotalsCard({ h, t, s }: { h: Habit; t: HabitToday; s: HabitsState }) {
  const x = extraOf(h.code)
  const abstain = h.kind === 'abstain'
  const unitWord = abstain || h.kind === 'boolean' ? 'يوم' : h.period === 'week' ? 'جلسة' : h.unit
  const done = t.state === 'done' || t.state === 'pending'
  const total = x.total + (done && !abstain ? (h.kind === 'boolean' ? 1 : Math.max(t.value, h.target)) : 0)
  const totalWord = unitAfter(total, unitWord)
  const since = dayLong(x.startIso)
  // the counts since the start (Habitify's summary): «منجزة 12 · متخطاة 1 · إجازة 1 · فائتة 2»
  const c = allCounts(h, s)
  const countsLine = (abstain
    ? [['done', c.done], ['slip', c.slip], ['vacation', c.vacation]] as const
    : [['done', c.done], ['partial', c.partial], ['skipped', c.skipped], ['vacation', c.vacation], ['missed', c.missed]] as const
  ).filter(([k, n]) => n > 0 || k === 'done').map(([k, n]) => `${stateWord(h, k)} ${n}`).join(' · ')
  return (
    <Card aria-labelledby="hb-tot-h">
      <CardHeader icon="star" hue="hab" title={abstain ? 'أيام نظيفة' : 'إجمالي التكرارات'} sub={`منذ ${since}`} level={2} id="hb-tot-h" />
      <Stats cols={2}>
        {/* the captions name the measure (definite), they do not count it, so they agree with any number */}
        {/* no count-up here: the unit agrees with the final number, not with the numbers on the way */}
        <StatNumber value={total} animate={false} unit={total > 2 ? ` ${totalWord}` : undefined} label={abstain ? 'مجموع الأيام بلا انزلاق' : 'كل تكرار صوت للعادة'} hue={h.hue} />
        <StatNumber value={streakOf(h, s, t)} label={h.period === 'week' ? 'السلسلة بالأسابيع' : 'السلسلة بالأيام'} hue="moo" />
      </Stats>
      <dl className="hb-facts">
        <div><dt>{abstain ? 'اليوم' : h.period === 'week' ? 'هذا الأسبوع' : 'اليوم'}</dt><dd>{abstain ? (t.slipped ? 'انزلاق مسجَّل' : 'نظيف حتى الآن') : h.period === 'week' ? `${(WEEK_PROGRESS[h.code] ?? 0) + (done ? 1 : 0)} من ${amount(h.target, 'جلسة')}` : h.kind === 'boolean' ? (done ? 'منجزة' : 'لم تُسجَّل بعد') : `${done ? Math.max(t.value, h.target) : t.value} من ${amount(h.target, h.unit)}`}</dd></div>
        {abstain ? <div><dt>انزلاقات الدورة</dt><dd>{windowStats(h, 'cycle', s, t).counts.slip}</dd></div> : x.adherence != null && <div><dt>الالتزام في الدورة</dt><dd>{x.adherence}%</dd></div>}
        {x.challenge && <div><dt>التحدّي</dt><dd>{`${x.challenge.achieved} من ${amount(x.challenge.total, 'يوم')} · بقي ${amount(x.challenge.remaining, 'يوم')}`}</dd></div>}
      </dl>
      <p className="t-label hb-counts">{countsLine}</p>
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
