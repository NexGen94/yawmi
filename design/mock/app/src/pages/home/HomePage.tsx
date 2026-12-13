/* الرئيسية: the reference page of Phase 4. Every other page is measured against this one.
   The page follows the time (02-ia §2.5): ONE prominent button, the next step —
   morning not saved → «بدء يومية الصباح» · saved, before 15:00 → «بدء تركيز 50 دقيقة» ·
   from 15:00 → «إغلاق اليوم» · closed → none, a «أُغلق اليوم» card instead.
   The current group of habits comes first with «الآن»; no group is folded; done rows stay in place.
   1440: two columns (rings + next step + habits | «أهدافي الجارية», tasks, dial, 7 days, late, day,
   mission, domains, favourites, summary). 768: one column, the side below in two columns. 390: one
   column, the side last.
   (Task 7) Home reads the LIVE habits (useLiveHabits: a created habit counts in done/total and shows
   in its group); «أهدافي الجارية» (ActiveGoals.tsx); in the morning at 390 the late list is one summary
   row that opens in place, so six habit rows still fit the first screen; the meditation row has a start
   link to `meditate`; the day summary carries the two AI lines, by «موضع ملخص اليوم», after the consent. */
import { useEffect, useState, type ReactNode } from 'react'
import {
  CURRENT_GROUP, DAY_CLOSED_SUMMARY, FOCUS_PLANS, FOCUS_SCORE, FOCUS_TODAY, HABIT_GROUPS, HABIT_SHORT,
  MORNING_ENTRY, REVIEW_WEEK, SETTINGS, TODAY, WEEK_COMPLETION, type Habit, type HabitGroup, type LateItem,
} from '@/data/mock'
import { findHabit, useLiveHabits } from '@/data/habits'
import { groupLine, useDomainGroups, useDomains } from '@/data/domains'
import { EMPTY_TODAY, actions, useStore } from '@/data/store'
import { useDay } from '@/mock/day'
import { useLayout } from '@/mock/layout'
import { setMock, useMock, type TimeOfDay } from '@/mock/state'
import { hrefOf } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  AiLine, Badge, Banner, Button, Card, CardHeader, Code, Dial, Dot, GroupHeader, HabitRow, Icon, NowTag, RingTrio, SegBar,
  Skeleton, StateFrame, Trip, countWord, type TrioItem,
} from '@/ui'
import { LateTaskLi, LateTaskRow, TodayTasksCard, useLateItems } from '../tasks'
import { ConsentDialog, ConsentNotice } from '../review-ask-settings/ai'
import { setRas, useRas } from '../review-ask-settings/ras-store'
import { MORNING_INSIGHT } from '../day/mock-extra'
import { SESSION_START_OF } from '../sessions/session-links'
import { ActiveGoalsCard } from './ActiveGoals'
import { InstallCard } from './InstallCard'
import { PlanStrip } from './PlanStrip'
import '../review-ask-settings/ras.css'
import './home.css'

/* ---------- derived numbers ---------- */
function useHomeNumbers() {
  const today = useStore((s) => s.habitToday)
  const mood = useStore((s) => s.moodToday)
  const { time } = useMock()
  const habits = useLiveHabits()
  const done = habits.filter((h) => ['done', 'pending'].includes(today[h.code]?.state) && !(h.kind === 'abstain' && !today[h.code]?.slipped)).length
  const total = habits.length
  const focus = FOCUS_TODAY[time]
  return { today, done, total, focus, mood }
}

function trioItems(n: ReturnType<typeof useHomeNumbers>, empty: boolean): TrioItem[] {
  const total = empty ? 0 : n.total
  const done = empty ? 0 : n.done
  return [
    { key: 'hab', label: 'العادات', hue: 'hab', value: total ? (done / total) * 100 : null, figure: total ? `${done}/${total}` : '0', unit: 'عادة', spoken: total ? `العادات: ${done} من ${total} منجزة اليوم` : 'لا عادات بعد', to: 'habits' },
    { key: 'foc', label: 'التركيز', hue: 'foc', value: (n.focus.minutes / n.focus.target) * 100, figure: String(n.focus.minutes), unit: `من ${n.focus.target} د`, spoken: `التركيز: ${n.focus.minutes} من ${n.focus.target} دقيقة`, to: 'focus' },
    { key: 'moo', label: 'المزاج', hue: 'moo', value: n.mood == null ? null : (n.mood / 5) * 100, figure: n.mood == null ? '–' : `${n.mood}/5`, unit: n.mood == null ? 'لم يُسجَّل' : 'صباحاً', spoken: n.mood == null ? 'المزاج: لم يُسجَّل بعد' : `المزاج: ${n.mood} من 5 صباحاً`, to: 'review?tab=mood' },
  ]
}

/* ---------- the next step: the ONE prominent button ---------- */
const FAVORITE = FOCUS_PLANS.find((p) => p.favorite)!
function NextStep({ boxed }: { boxed?: boolean }) {
  const day = useDay()
  let pre: string, title: string, btn: ReactNode, post: string
  switch (day.next) {
    case 'morning':
      pre = `${day.clockLong} · الصباح لم يُحفظ بعد`
      title = 'الخطوة التالية: يومية الصباح'
      btn = <Button variant="primary" icon="sun" to="day/morning" wide={!boxed}>بدء يومية الصباح</Button>
      post = 'ثلاث خطوات، نحو أربع دقائق'
      break
    case 'focus':
      pre = `${day.clockLong} · الصباح محفوظ`
      title = `الخطوة التالية: ${FAVORITE.title}`
      btn = <Button variant="primary" icon="play" to={`focus?plan=${FAVORITE.id}&start=1`} wide={!boxed}>{`بدء تركيز ${FAVORITE.minutes} دقيقة`}</Button>
      post = 'المدة من خطة الصباح'
      break
    case 'close':
      pre = `${day.clockLong} · اليوم لم يُغلق`
      title = 'الخطوة التالية: إغلاق اليوم'
      btn = <Button variant="primary" icon="moon" to="day/evening" wide={!boxed}>إغلاق اليوم</Button>
      post = 'المزاج أولاً، ويُحفظ مع الإغلاق'
      break
    default:
      return <ClosedCard boxed={boxed} />
  }
  if (!boxed) return <>{btn}</>
  return (
    <div className="next">
      <p>{pre}</p>
      <b>{title}</b>
      {btn}
      <p>{post}</p>
    </div>
  )
}

function ClosedCard({ boxed }: { boxed?: boolean }) {
  // (fix round 1) the evening AI lines live in the day summary card (SummaryInsight), once, as the real app
  const body = (
    <>
      <CardHeader icon="moon" hue="moo" title="أُغلق اليوم" sub="حُفظ المزاج والمشاعر مع الإغلاق" level={2} />
      <Button variant="quiet" icon="edit" to="day/evening">تعديل الإغلاق</Button>
    </>
  )
  return boxed ? <div className="next">{body}</div> : <Card>{body}</Card>
}

/* ---------- habits, the current group first ---------- */
function groupOrder(current: HabitGroup): HabitGroup[] {
  return [current, ...HABIT_GROUPS.map((g) => g.key).filter((k) => k !== current)]
}

/** (Task 7) A habit logged by a session page gets that page's start link (one small row action):
 *  the map lives with the sessions (SESSION_START_OF), so home names no habit code. */
const extraOf = (h: Habit) => SESSION_START_OF[h.code]

function HabitGroups({ two }: { two?: boolean }) {
  const today = useStore((s) => s.habitToday)
  const habits = useLiveHabits()
  const { time } = useMock()
  const current = CURRENT_GROUP[time]
  return (
    <>
      {groupOrder(current).map((g) => {
        const meta = HABIT_GROUPS.find((x) => x.key === g)!
        const rows = habits.filter((h) => h.group === g)
        const done = rows.filter((h) => ['done', 'pending'].includes(today[h.code]?.state)).length
        return (
          <section key={g} className="hgroup" aria-labelledby={`grp-${g}`}>
            <GroupHeader title={meta.title} id={`grp-${g}`}>
              {g === current && <NowTag />}
              <span className="grow" />
              <span>{`${done} من ${rows.length}`}</span>
            </GroupHeader>
            <div className={two ? 'rows2' : 'rows'}>
              {rows.map((h) => (
                <HabitRow
                  key={h.code}
                  habit={h}
                  today={today[h.code] ?? EMPTY_TODAY}
                  linkTitle
                  info
                  extraAction={extraOf(h)}
                  onTick={() => actions.tickHabit(h.code)}
                  onUntick={() => actions.untickHabit(h.code)}
                  onStep={() => actions.addStep(h.code)}
                  onSkip={() => actions.skipHabit(h.code)}
                  onUnskip={() => actions.unskipHabit(h.code)}
                  onSlip={() => actions.slipHabit(h.code)}
                />
              ))}
            </div>
          </section>
        )
      })}
    </>
  )
}

/* ---------- late and not done ---------- */
function LateRowPhone({ item }: { item: LateItem }) {
  const today = useStore((s) => s.habitToday)
  if (item.kind === 'task') return <LateTaskRow item={item} />
  if (item.kind === 'habit' && item.habit) {
    const h = findHabit(item.habit)
    if (!h) return null
    return <HabitRow habit={h} today={today[h.code] ?? EMPTY_TODAY} late={item.note} linkTitle onTick={() => actions.tickHabit(h.code)} onUntick={() => actions.untickHabit(h.code)} onSkip={() => actions.skipHabit(h.code)} onUnskip={() => actions.unskipHabit(h.code)} onStep={() => actions.addStep(h.code)} />
  }
  return (
    <a className="hrow t-late" data-state="due" href={hrefOf(`goals/${item.goal}`)}>
      <span className="htile" aria-hidden="true"><Icon name="clock" /></span>
      <span className="htext">
        <span className="htitle">{item.title}</span>
        <span className="hsub late-t"><span className="dot" aria-hidden="true" />{item.note}{item.outcome && <> · <Code>{item.outcome}</Code></>}</span>
      </span>
      <span className="hcheck" aria-hidden="true"><Icon name="chev" /></span>
    </a>
  )
}

function LateList({ max = 3 }: { max?: number }) {
  // (features round) overdue tasks join the static late items as the «task» kind (pages/tasks)
  const items = useLateItems()
  return (
    <section className="rows" aria-labelledby="late-h">
      <GroupHeader title="قيد الاستحقاق" id="late-h" level={2}><span className="grow" /><span>{items.length}</span></GroupHeader>
      {items.slice(0, max).map((it) => <LateRowPhone key={it.id} item={it} />)}
      {items.length > max && <Button variant="quiet" to="goals?view=late">{`عرض الكل (${items.length})`}</Button>}
    </section>
  )
}

/** (Task 7) The phone's morning: «المتأخر» first AND six habit rows in the first screen (02-ia §2.5 and
 *  §4). The late list becomes ONE compact summary («5 متأخرة», the most urgent title, a chevron) beside
 *  the next-step button, on the button's own line, so it takes no height of its own; the chevron opens
 *  the list in place under that line (the first three rows, then «عرض الكل (n)» → the late view). */
function MorningTop({ children }: { children: ReactNode }) {
  const items = useLateItems()
  const [open, setOpen] = useState(false)
  if (!items.length) return <>{children}</>
  const n = items.length
  const count = `${n} قيد الاستحقاق`
  // the visible summary is the count and the chevron only (a cut title misled: fix round 1); the
  // spoken name lists every late item, the most late first, as the opened list does
  const spoken = `${count}: ${items.map((it) => it.title).join('، ')}`
  return (
    <section className="morning-top" aria-label="الخطوة التالية وما قيد الاستحقاق">
      <div className="next-row">
        {children}
        <button type="button" className="late-sum t-late" aria-expanded={open} aria-controls="late-sum-list" aria-label={spoken} onClick={() => setOpen(!open)}>
          <b className="ls-count" aria-hidden="true">{count}</b>
          <Icon name="down" className={open ? 'ls-chev on' : 'ls-chev'} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <div id="late-sum-list" className="rows">
          {items.slice(0, 3).map((it) => <LateRowPhone key={it.id} item={it} />)}
          {n > 3 && <Button variant="quiet" to="goals?view=late">{`عرض الكل (${n})`}</Button>}
        </div>
      )}
    </section>
  )
}

function LateCard() {
  const today = useStore((s) => s.habitToday)
  const items = useLateItems()
  return (
    <Card hue="late">
      <CardHeader title="قيد الاستحقاق وغير المنجز" level={2} end={<Badge tone="late">{items.length}</Badge>} />
      <div>
        {items.map((it) => {
          if (it.kind === 'task') return <LateTaskLi key={it.id} item={it} />
          const h = it.habit ? findHabit(it.habit) : undefined
          const done = h && ['done', 'pending'].includes(today[h.code]?.state)
          return (
            <div key={it.id} className="late-li t-late">
              <Dot hue="late" />
              <a className="tt" href={hrefOf(h ? `habits/${h.code}` : `goals/${it.goal}`)}>{it.title}</a>
              <small>{it.note}{it.outcome && <> · <Code>{it.outcome}</Code></>}</small>
              {h ? (
                <button type="button" className="hact lact" aria-pressed={!!done} aria-label={`${done ? 'إلغاء تأشير' : 'تأشير'}: ${h.title}`} onClick={() => (done ? actions.untickHabit(h.code) : actions.tickHabit(h.code))}>
                  {done ? 'سُجّلت' : 'تأشير'}
                </button>
              ) : (
                <a className="hact lact" href={hrefOf(`goals/${it.goal}`)} aria-label={`فتح: ${it.title}`}><Icon name="chev" size="s" /></a>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

/* ---------- side cards ---------- */
function FocusScoreCard({ big }: { big?: boolean }) {
  return (
    <Card to="focus" hue="foc">
      <CardHeader icon="pulse" hue="foc" title="درجة التركيز" sub="أمس · تقدير من الجلسات" level={2} chevron />
      {big ? (
        <>
          <div className="dial-center"><Dial value={FOCUS_SCORE.yesterday} big label={`درجة التركيز أمس ${FOCUS_SCORE.yesterday} من 100، تقدير`} /></div>
          <Trip items={[{ label: 'الأعلى هذا الأسبوع', value: FOCUS_SCORE.weekHigh }, { label: 'الأدنى', value: FOCUS_SCORE.weekLow }, { label: 'المتوسط', value: FOCUS_SCORE.weekAvg }]} />
        </>
      ) : (
        <div className="dialwrap">
          <Trip column items={[{ label: 'الأعلى هذا الأسبوع', value: FOCUS_SCORE.weekHigh }, { label: 'الأدنى', value: FOCUS_SCORE.weekLow }, { label: 'المتوسط', value: FOCUS_SCORE.weekAvg }]} />
          <Dial value={FOCUS_SCORE.yesterday} label={`درجة التركيز أمس ${FOCUS_SCORE.yesterday} من 100، تقدير`} />
        </div>
      )}
    </Card>
  )
}

function WeekBar() {
  const avg = Math.round(WEEK_COMPLETION.slice(0, 6).reduce((a, b) => a + b, 0) / 6)
  return <SegBar value={avg - 1} caption="آخر 7 أيام" spoken={`آخر 7 أيام: ${avg - 1} بالمئة من العادات`} />
}

function DayEntriesCard() {
  const day = useDay()
  const morning = day.morningSaved ? `حُفظت · ${MORNING_ENTRY.plannedMinutes} دقيقة مقررة` : 'لم تُحفظ بعد'
  const evening = day.dayClosed ? 'أُغلق اليوم' : 'لم يُغلق بعد'
  return (
    <Card>
      <CardHeader title="إدخالات اليوم" level={2} />
      <a className="list-row" href={hrefOf('day/morning')}><span className="tile t-moo"><Icon name="sun" /></span><span className="grow"><b>الصباح</b><span className="t-small" style={{ display: 'block' }}>{morning}</span></span><Icon name="chev" className="muted" /></a>
      <a className="list-row" href={hrefOf('day/evening')}><span className="tile t-foc"><Icon name="moon" /></span><span className="grow"><b>المساء</b><span className="t-small" style={{ display: 'block' }}>{evening}</span></span><Icon name="chev" className="muted" /></a>
    </Card>
  )
}

function ReviewDayCard() {
  if (REVIEW_WEEK.reviewed) return null
  return (
    <Card to="review" hue="foc">
      <CardHeader icon="cal" hue="foc" title="مراجعة الأسبوع" sub={`اليوم يوم المراجعة · ${REVIEW_WEEK.range}`} level={2} chevron />
    </Card>
  )
}

function MissionCard() {
  const { pageState } = useMock()
  const empty = pageState === 'empty'
  return (
    <Card>
      {/* «عرض» opens the goals group's page for the two texts; they are written in the settings */}
      <CardHeader title="رسالتي ورؤيتي" level={2} end={<Button variant="quiet" to={empty ? 'settings?section=profile' : 'mission'}>{empty ? 'كتابة' : 'عرض'}</Button>} />
      {empty ? (
        <p className="t-label">(رسالتي) (رؤيتي) · <a href={hrefOf('settings?section=profile')} style={{ color: 'var(--accent)' }}>كتابتهما من الإعدادات</a></p>
      ) : (
        <div className="mission">
          <div><h3>رسالتي</h3><p>{SETTINGS.mission}</p></div>
          <div><h3>رؤيتي</h3><p>{SETTINGS.vision}</p></div>
        </div>
      )}
    </Card>
  )
}

/** The outcomes by domain (data/domains.ts: «بلا مجال» last when an outcome has none). Gone with
 *  «إظهار المجالات» off (the owner's decision of 2026-11-16). */
function DomainsCard() {
  const show = useDomains((s) => s.show)
  const groups = useDomainGroups()
  if (!show) return null
  return (
    <Card>
      <CardHeader title="المجالات" level={2} end={<Button variant="quiet" to="goals">الأهداف</Button>} />
      <div className="domains">
        {groups.map((d) => {
          const os = d.outcomes
          return (
            <a key={d.key} className={`domain t-${d.hue}`} href={hrefOf(`goals?domain=${d.key}`)}>
              <span className="tile"><Icon name={d.icon} /></span>
              <span className="grow"><b>{d.title}</b><span className="t-small" style={{ display: 'block' }}>{groupLine(os)}</span></span>
            </a>
          )
        })}
      </div>
    </Card>
  )
}

function FavoritesCard() {
  return (
    <Card>
      <CardHeader title="المفضلة من خطط التركيز" level={2} />
      <div className="chips">
        {FOCUS_PLANS.filter((p) => p.favorite).map((p) => (
          <a key={p.id} className="chip" href={hrefOf(`focus?plan=${p.id}&start=1`)}><Icon name="play" size="xs" />{p.title} · <span className="n">{p.minutes}</span> د</a>
        ))}
      </div>
    </Card>
  )
}

function SummaryCard() {
  const day = useDay()
  const { time } = useMock()
  const f = FOCUS_TODAY[time]
  return (
    <Card>
      <CardHeader title="ملخص اليوم" level={2} />
      {day.morningSaved ? (
        <ul className="summary">
          {MORNING_ENTRY.priorities.map((p, i) => <li key={p}>{p}{time === 'evening' && i === 0 && <span className="muted"> · منجزة</span>}</li>)}
        </ul>
      ) : (
        <p className="t-label">لم تُحدَّد أولويات بعد</p>
      )}
      <p className="t-label" style={{ marginTop: 10 }}>{`التركيز: ${f.minutes} من ${f.target} دقيقة · للوعي الذاتي`}</p>
      <SummaryInsight />
    </Card>
  )
}

/** (G5, B13) The two AI lines under the day summary, with «تقدير» and their sources, by «موضع ملخص
 *  اليوم» (the real app's rule, web/pages/home summaryInsight): «في الصباح» → the morning insight once
 *  the morning is saved, until the day is closed · «بعد إغلاق اليوم» → the evening lines once the day is
 *  closed (here only: the «أُغلق اليوم» card no longer repeats them). Gated by the ONE shared AI consent: before
 *  it, the paused notice and the consent dialog (the same as «اسأل», the review and the settings). */
function SummaryInsight() {
  const day = useDay()
  const today = useStore((s) => s.habitToday)
  const consent = useStore((s) => s.aiConsent)
  const checkin = useRas((s) => s.checkin)
  const maxLines = useRas((s) => s.lines)
  const [asking, setAsking] = useState(false)
  // (2026-11-16) before the lines appear, their place says when they will: the kicker and one line
  const lines = countWord(maxLines, 'سطر')
  const when = checkin === 'morning'
    ? { kicker: 'رؤية الصباح', text: day.dayClosed ? 'رؤية الصباح تُعرض حتى إغلاق اليوم.' : `يظهر هنا ${lines} من رؤية الصباح بعد حفظ يومية الصباح.` }
    : { kicker: 'رؤية المساء', text: `يظهر هنا ${lines} من رؤية المساء بعد إغلاق اليوم.` }
  const shownNow = checkin === 'morning' ? day.morningSaved && !day.dayClosed : day.dayClosed
  const whenLine = <p className="sum-when"><span className="as-kicker"><Icon name="sparkle" size="xs" />{when.kicker}</span><span className="t-small">{when.text}</span></p>
  // (م12) the two lines carry their sources and hide in one tap; before the consent they are the numbers alone
  const doneN = Object.values(today).filter((t) => t.state === 'done' || t.state === 'pending').length
  const totalN = Object.keys(today).length
  const plainLines = [`أنجزت ${doneN} من ${totalN} عادة اليوم حتى الآن.`, `بقي ${Math.max(0, totalN - doneN)} من عاداتك اليوم، ولا شيء مستعجل.`]
  const fromLines = ['أرقام عاداتك في آخر 7 أيام، من سجلّك على هذا الحساب.', 'يومية الصباح ومزاجك المسجّل هذا الأسبوع، بإذنك.']
  if (!consent) {
    return (
      <div className="sum-ai">
        <div className="sum-lines">{plainLines.map((l, i) => <AiLine key={i} id={`home-plain-${i}`} text={l} plain={l} from="أرقام اليوم على هذا الجهاز، بلا ذكاء اصطناعي." />)}</div>
        {!shownNow && whenLine}
        <ConsentNotice onEnable={() => setAsking(true)} />
        <ConsentDialog open={asking} onOpenChange={setAsking} onConsent={(p) => { actions.grantConsent(p); actions.toast('فُعّل الذكاء الاصطناعي') }} />
      </div>
    )
  }
  let body: ReactNode
  // the real app's rule (web/pages/home summaryInsight): «في الصباح» → the morning insight until the day
  // is closed; «بعد إغلاق اليوم» → the evening lines once it is closed
  const source = checkin === 'morning'
    ? (day.morningSaved && !day.dayClosed ? { kicker: 'رؤية الصباح', ...MORNING_INSIGHT } : null)
    : (day.dayClosed ? { kicker: 'رؤية المساء', ...DAY_CLOSED_SUMMARY } : null)
  if (source) {
    body = (
      <>
        <p className="as-kicker"><Icon name="sparkle" size="xs" />{`${source.kicker} · تقدير`}</p>
        <div className="sum-lines">{source.lines.slice(0, Math.min(2, maxLines)).map((l, i) => <AiLine key={l} id={`home-${source.kicker}-${i}`} text={l} plain={plainLines[i] ?? plainLines[0]} from={`${fromLines[i] ?? fromLines[0]} (${countWord(source.sources, 'مصدر')}).`} />)}</div>
      </>
    )
  } else {
    body = (
      <>
        {whenLine}
        <p className="t-small"><a className="st-link" href={hrefOf('settings?section=ai')}>موضع الملخص في الإعدادات</a></p>
      </>
    )
  }
  return <div className="sum-ai">{body}</div>
}

/* ---------- skeletons in the shape of the page ---------- */
function PhoneSkeleton() {
  return (
    <div className="home-col">
      <Skeleton card h={150} shape="card" />
      <Skeleton h={52} shape="pill" />
      <Skeleton w={140} h={18} />
      {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} h={68} shape="row" />)}
    </div>
  )
}
function DeskSkeleton() {
  return (
    <div className="dgrid">
      <div className="dcol">
        <Skeleton card h={180} shape="card" />
        <Skeleton card h={420} shape="card" />
      </div>
      <div className="dcol">
        <Skeleton card h={300} shape="card" />
        <Skeleton card h={56} shape="pill" />
        <Skeleton card h={160} shape="card" />
      </div>
    </div>
  )
}

const EMPTY = {
  icon: 'plus' as const,
  title: 'لا عادات بعد',
  text: 'العادات المستحقة اليوم تظهر هنا بمجموعاتها الثلاث، سطراً لكل عادة.',
}

/* ---------- the page ---------- */
const TIMES: TimeOfDay[] = ['morning', 'day', 'evening']
export default function HomePage({ query }: PageProps) {
  const layout = useLayout()
  // index sub-states: `?time=morning|day|evening` (the toolbar's time) and `?ai=morning` (G5: the
  // consent given and «موضع ملخص اليوم» = «في الصباح», so the two lines show in the day summary)
  useEffect(() => { if (TIMES.includes(query.time as TimeOfDay)) setMock({ time: query.time as TimeOfDay }) }, [query.time])
  useEffect(() => { if (query.ai === 'morning') { actions.grantConsent(); setRas({ checkin: 'morning' }) } }, [query.ai])
  const day = useDay()
  const n = useHomeNumbers()
  const { pageState } = useMock()
  const empty = pageState === 'empty'
  const trio = trioItems(n, empty)
  // on a phone the line under the date is one line: the cycle day
  // as «اليوم 16 من 84» (the year and «الدورة 1» are on the goals page) (06-review ع-3، م-11)
  const phoneMeta = `اليوم ${TODAY.cycle.day} من ${TODAY.cycle.length}`
  const header = <PageHeader title={TODAY.dateLong} meta={layout === 'phone' ? phoneMeta : TODAY.cycleLine} />
  const offlineText = 'التسجيل يُحفظ على هذا الجهاز، ويُرسل عند عودة الاتصال.'
  const emptyState = { ...EMPTY, action: <span className="hb-pbtns"><Button variant="primary" icon="sparkle" to="habits/first">البداية صغيرة</Button><Button variant="tonal" icon="plus" to="habits/new">عادة جديدة</Button></span> }

  if (layout === 'desk') {
    return (
      <>
        {header}
        {/* the page frame draws the loading skeleton only; an error is said once, in the habits card it
            affects (02-ia §2.6; two banners said it twice before: 06-review م-9) */}
        <StateFrame skeleton={<DeskSkeleton />} className="home-frame" state={pageState === 'error' ? 'normal' : undefined}>
          <div className="dgrid">
            <div className="dcol">
              <Card className="hero-card">
                <RingTrio items={trio} big />
                <NextStep boxed />
              </Card>
              {!empty && <PlanStrip />}
              <Card>
                <CardHeader title="عادات اليوم" sub={empty ? undefined : `${n.done} من ${n.total} منجزة · المجموعة الحالية أولاً`} level={2} />
                <StateFrame skeleton={null} empty={emptyState} offlineText={offlineText} errorText="تعذّر تحديث العادات الآن. هذه آخر نسخة محفوظة.">
                  <div className="home-groups"><HabitGroups two /></div>
                </StateFrame>
              </Card>
              <InstallCard />
            </div>
            <div className="dcol">
              {/* «أهدافي الجارية» first (research §3.4), then «مهام اليوم» (only when a task is due today) */}
              <ActiveGoalsCard max={4} />
              {!empty && <TodayTasksCard />}
              <FocusScoreCard big />
              <WeekBar />
              {!empty && <LateCard />}
              <ReviewDayCard />
              <DayEntriesCard />
              <MissionCard />
              <DomainsCard />
              <FavoritesCard />
              <SummaryCard />
            </div>
          </div>
        </StateFrame>
      </>
    )
  }

  if (layout === 'tablet') {
    return (
      <>
        {header}
        <StateFrame skeleton={<DeskSkeleton />} state={pageState === 'error' ? 'normal' : undefined}>
          <Card className="hero-card stack">
            <RingTrio items={trio} />
            <NextStep boxed />
          </Card>
          {!empty && <PlanStrip />}
          {day.next === 'morning' && !empty && <LateCard />}
          <Card>
            <CardHeader title="عادات اليوم" sub={empty ? undefined : `${n.done} من ${n.total} منجزة`} level={2} />
            <StateFrame skeleton={null} empty={emptyState} offlineText={offlineText} errorText="تعذّر تحديث العادات الآن. هذه آخر نسخة محفوظة.">
              <div className="home-groups"><HabitGroups two /></div>
            </StateFrame>
          </Card>
          <InstallCard />
          <div className="side-grid">
            <ActiveGoalsCard max={3} />
            {day.next !== 'morning' && !empty && <LateCard />}
            {!empty && <TodayTasksCard />}
            <FocusScoreCard />
            <ReviewDayCard />
            <DayEntriesCard />
            <MissionCard />
            <DomainsCard />
            <FavoritesCard />
            <SummaryCard />
          </div>
        </StateFrame>
      </>
    )
  }

  // phone
  return (
    <>
      {header}
      <StateFrame skeleton={<PhoneSkeleton />} className="home-col">
        {/* the board's ring card, tighter (86px rings) so six habit rows fit the first screen (ع-3) */}
        <Card pad="tight" className="trio-card"><RingTrio items={trio} dense /></Card>
        {day.next === 'morning' && !empty ? <MorningTop><NextStep /></MorningTop> : <NextStep />}
        {pageState === 'offline' && <Banner tone="off">{offlineText}</Banner>}
        {empty ? (
          <Card><StateFrame state="empty" skeleton={null} empty={emptyState}>{null}</StateFrame></Card>
        ) : (
          <PhoneGroups lateAfterCurrent={day.next !== 'morning'} />
        )}
        {empty && <ReviewDayCard />}
        {empty && <ActiveGoalsCard max={3} />}
        <DayEntriesCard />
        <MissionCard />
        <DomainsCard />
        <FavoritesCard />
        <SummaryCard />
      </StateFrame>
    </>
  )
}

/** On a phone the late list sits after the current group (before it in the morning), and the weekly
 *  review card right after the current group (02-ia §2.5; it came after all groups: 06-review م-1).
 *  Rows are dense: one line, the short name, 60px (the board's row), so the first screen holds six. */
function PhoneGroups({ lateAfterCurrent }: { lateAfterCurrent: boolean }) {
  const today = useStore((s) => s.habitToday)
  const habits = useLiveHabits()
  const { time } = useMock()
  const current = CURRENT_GROUP[time]
  return (
    <>
      {groupOrder(current).map((g, i) => {
        const meta = HABIT_GROUPS.find((x) => x.key === g)!
        const rows = habits.filter((h) => h.group === g)
        const done = rows.filter((h) => ['done', 'pending'].includes(today[h.code]?.state)).length
        return (
          <div key={g} style={{ display: 'contents' }}>
            <section className="rows" aria-labelledby={`grp-${g}`}>
              <GroupHeader title={meta.title} id={`grp-${g}`} level={2}>
                {g === current && <NowTag />}
                <span className="grow" />
                <span>{`${done} من ${rows.length}`}</span>
              </GroupHeader>
              {rows.map((h) => (
                <HabitRow
                  key={h.code}
                  habit={h}
                  today={today[h.code] ?? EMPTY_TODAY}
                  linkTitle
                  info
                  dense
                  shortTitle={HABIT_SHORT[h.code]}
                  extraAction={extraOf(h)}
                  onTick={() => actions.tickHabit(h.code)}
                  onUntick={() => actions.untickHabit(h.code)}
                  onStep={() => actions.addStep(h.code)}
                  onSkip={() => actions.skipHabit(h.code)}
                  onUnskip={() => actions.unskipHabit(h.code)}
                  onSlip={() => actions.slipHabit(h.code)}
                />
              ))}
            </section>
            {i === 0 && <InstallCard />}
            {i === 0 && <ReviewDayCard />}
            {i === 0 && <PlanStrip />}
            {i === 0 && lateAfterCurrent && <LateList />}
            {i === 0 && <ActiveGoalsCard max={3} />}
            {i === 0 && <TodayTasksCard />}
          </div>
        )
      })}
    </>
  )
}
