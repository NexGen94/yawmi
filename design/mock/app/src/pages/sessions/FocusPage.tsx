/* التركيز · الخمول (web/src/pages/focus/index.tsx): the session card first — the ring that becomes the
   timer, the three durations (a preference, not a rule), the favourites that start at once, the plan
   and goal lines (?plan= ?goal=), and the ONE prominent «بدء». Then the score of the day (the board's
   dial), the hours, and «الخطط»: plans («اختيار»، «تفضيل»، «إيقاف»)، the two templates, a new plan,
   the scheduled blocks and the stopped plans. While a session runs this page hands the screen to
   #focus/session (م6). 390: one column. 768: session card wide, the rest in two columns. 1440: two. */
import { useEffect, useState, type FormEvent } from 'react'
import { FOCUS_SCORE, FOCUS_TODAY, FOCUS_HOURS, GOALS, SETTINGS, type FocusPlan } from '@/data/mock'
import { getStore, useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  Button, Card, CardHeader, Chip, Chips, Code, Dial, Disclosure, GroupHeader, Icon, Ring, Segmented, Skeleton,
  StateFrame, TextField, Trip, cx,
  minutesWord,
  Select,
} from '@/ui'
import { useLiveHabits } from '@/data/habits'
import { FOCUS_BLOCK_PLANS, FOCUS_TEMPLATES_REAL, planHabits, WEEKDAYS_LONG } from './mock-extra'
import { BusyWhy, HourBars, Plant, SessionBusy } from './parts'
import { getSess, sess, useBusyWith, useSess } from './session-store'
import './sessions.css'

const DURATIONS = [25, 50, 90]
const goalOf = (ref?: string | null) => (ref ? GOALS.find((g) => g.ref === ref) : undefined)
const OFFLINE_PLANS = 'تغيير الخطط يحتاج اتصالاً. الجلسة نفسها تعمل بلا اتصال، وتُحفظ على هذا الجهاز.'

/** Today's minutes, target and score: the mock's moment plus the sessions saved on this visit. */
export function useFocusToday() {
  const { time, pageState } = useMock()
  const extra = useSess((s) => s.focusExtra)
  const empty = pageState === 'empty'
  const base = empty ? 0 : FOCUS_TODAY[time].minutes
  const minutes = base + extra
  const target = FOCUS_TODAY[time].target || SETTINGS.targets.focusDailyMin
  const score = Math.round(100 * Math.min(1, minutes / target))
  return { minutes, target, score, empty }
}

/* ---------- the session card (idle) ---------- */
function SessionCard({ wide }: { wide: boolean }) {
  const minutes = useSess((s) => s.minutes)
  const planId = useSess((s) => s.planId)
  const goalRef = useSess((s) => s.goal)
  const plans = useSess((s) => s.plans)
  const saved = useSess((s) => s.saved)
  const { pageState } = useMock()
  const empty = pageState === 'empty'
  const plan = plans.find((p) => p.id === planId)
  const goal = goalOf(goalRef)
  const favorites = empty ? [] : plans.filter((p) => p.favorite)
  const title = plan?.title ?? 'جلسة تركيز'
  // one session at a time: «بدء» and the favourites wait while a meditation or a breathing session runs
  const busy = useBusyWith('focus')
  const start = () => {
    if (sess.startFocus({ minutes, title, planId: plan?.id, goal: goalRef ?? undefined })) navigate('focus/session')
  }
  const startPlan = (p: FocusPlan) => {
    if (sess.startFocus({ minutes: p.minutes, title: p.title, planId: p.id, goal: p.goal })) navigate('focus/session')
  }
  const ring = (
    <div className="ss-ringwrap" role="img" aria-label={`الجلسة التالية: ${minutesWord(minutes)}${plan ? `، ${plan.title}` : ''}`}>
      <Ring value={0} hue="foc" size={wide ? 220 : 188}>
        <span className="n ss-ring-n">{minutes}</span>
        <span className="cap">دقيقة</span>
      </Ring>
    </div>
  )
  const controls = (
    <div className="ss-controls">
      {saved && (
        <div className="ss-saved" role="status">
          <Plant stage={saved.stage} size={56} />
          <div>
            <b>{`حُفظت الجلسة: ${minutesWord(saved.minutes)}`}</b>
            <span>{`المقرر ${saved.planned} · النبتة في المرحلة ${saved.stage} من 4`}</span>
            {saved.habit && <span>{saved.habit}</span>}
          </div>
        </div>
      )}
      {plan && (
        <p className="ss-line">
          <Icon name="list" size="s" />
          <span className="grow"><bdi>{plan.title}</bdi>{` · ${minutesWord(plan.minutes)}`}</span>
          <Button variant="quiet" size="m" onClick={() => sess.clearPlan()}>إزالة الخطة</Button>
        </p>
      )}
      {goal && (
        <p className="ss-line">
          <Icon name="target" size="s" />
          <span className="grow">الهدف المرتبط: <bdi>{goal.title}</bdi> · <Code>{goal.outcome}</Code></span>
          <Button variant="quiet" size="m" onClick={() => sess.setGoal(null)}>إزالة الربط</Button>
        </p>
      )}
      <div className="ss-field">
        <Segmented
          label="المدة"
          value={DURATIONS.includes(minutes) && !plan ? String(minutes) : ''}
          onChange={(id) => sess.setMinutes(Number(id))}
          options={DURATIONS.map((d) => ({ id: String(d), label: `${d} دقيقة` }))}
        />
        <p className="ss-note">المدد الثلاث تفضيل، لا قاعدة.</p>
      </div>
      {busy && <SessionBusy session={busy} />}
      <Button variant="primary" icon="play" wide disabled={!!busy} onClick={start}>{`بدء تركيز ${minutesWord(minutes, 'acc')}`}</Button>
      {busy && <BusyWhy what="بدء تركيز" />}
      {/* (م10، W8) one slow breath before the focus: a link, never a gate (one sec، Clearspace) */}
      {!busy && (
        <div className="ss-breathe">
          <Button variant="quiet" icon="wind" to="breath">التنفّس أولاً</Button>
          <span className="ss-note">دقيقة تنفّس تهدّئ البداية، ثم العودة والبدء. اختياري تماماً.</span>
        </div>
      )}
      {favorites.length > 0 && (
        <div className="ss-field">
          <h3 className="ss-mini-h" id="fav-h">المفضلة: تبدأ بلمسة</h3>
          <div className="chips" role="group" aria-labelledby="fav-h">
            {favorites.map((p) => (
              <button key={p.id} type="button" className="chip ss-fav-chip" disabled={!!busy} onClick={() => startPlan(p)} aria-label={`بدء ${p.title}، ${minutesWord(p.minutes)}`}>
                <Icon name="play" size="xs" /><bdi>{p.title}</bdi> · <span className="n">{p.minutes}</span> د
              </button>
            ))}
          </div>
        </div>
      )}
      {pageState === 'offline' && <p className="ss-note">الجلسة تعمل بلا اتصال، وتُحفظ على هذا الجهاز حتى يعود الاتصال.</p>}
    </div>
  )
  return (
    <Card className={cx('ss-hero', wide && 'wide')} hue="foc" aria-labelledby="ss-hero-h">
      <h2 className="sr" id="ss-hero-h">جلسة التركيز</h2>
      {ring}
      {controls}
    </Card>
  )
}

/* ---------- the score of the day: the board's dial ---------- */
function ScoreCard() {
  const t = useFocusToday()
  return (
    <Card hue="foc">
      <CardHeader icon="pulse" hue="foc" title="درجة التركيز" sub="اليوم · تقدير من الجلسات" level={2} />
      <StateFrame skeleton={<div className="ss-center"><Skeleton round w={180} h={180} /></div>} errorText="تعذّر تحديث الدرجة الآن. هذه آخر قيمة محفوظة.">
        <div className="ss-center"><Dial value={t.score} big label={`درجة التركيز اليوم ${t.score} من 100: ${t.minutes} من ${t.target} دقيقة، للوعي الذاتي`} /></div>
        <p className="ss-score-line"><span className="n">{t.minutes}</span> من <span className="n">{t.target}</span> دقيقة · للوعي الذاتي</p>
        {!t.empty && <Trip items={[{ label: 'الأعلى هذا الأسبوع', value: FOCUS_SCORE.weekHigh }, { label: 'الأدنى', value: FOCUS_SCORE.weekLow }, { label: 'المتوسط', value: FOCUS_SCORE.weekAvg }]} />}
      </StateFrame>
    </Card>
  )
}

function HoursCard() {
  const { time, pageState } = useMock()
  const extra = useSess((s) => s.focusExtra)
  const cut = time === 'morning' ? 0 : time === 'day' ? 6 : FOCUS_HOURS.length
  const values = FOCUS_HOURS.map((m, i) => (pageState === 'empty' || i >= cut ? 0 : m))
  const nowIdx = time === 'morning' ? 0 : time === 'day' ? 5 : 13
  if (extra) values[nowIdx] += extra
  return (
    <Card hue="foc">
      <CardHeader icon="clock" hue="foc" title="توزيع الساعات" sub="اليوم، من 8 صباحاً إلى 10 مساءً" level={2} />
      <StateFrame skeleton={<Skeleton h={120} shape="line" />} errorText="تعذّر تحديث الساعات الآن. هذه آخر نسخة محفوظة.">
        <HourBars values={values} spokenNote="اليوم" />
      </StateFrame>
    </Card>
  )
}

/* ---------- «الخطط» ---------- */
function PlanRow({ p, chosen, offline }: { p: FocusPlan; chosen: boolean; offline: boolean }) {
  const goal = goalOf(p.goal)
  return (
    <div className={cx('ss-plan', chosen && 'on')}>
      <button type="button" className="ss-plan-pick" aria-pressed={chosen} onClick={() => sess.choosePlan(p)} aria-label={`اختيار ${p.title} للجلسة التالية`}>
        <span className="tile t-foc"><Icon name={chosen ? 'check' : 'timer'} /></span>
        <span className="grow">
          <b><bdi>{p.title}</bdi></b>
          <small>{minutesWord(p.minutes)}{goal && <> · <Code>{goal.outcome}</Code> <bdi>{goal.title}</bdi></>}</small>
        </span>
      </button>
      <button type="button" className="icbtn ss-star" aria-pressed={p.favorite} aria-label={`مفضلة: ${p.title}`} disabled={offline} onClick={() => sess.toggleFavorite(p.id)}>
        <Icon name="star" />
      </button>
      <Button variant="quiet" size="m" className="ss-stop" disabled={offline} onClick={() => sess.stopPlan(p.id)} aria-label={`إيقاف ${p.title}`}>إيقاف</Button>
    </div>
  )
}

function NewPlanForm({ offline }: { offline: boolean }) {
  const goalRef = useSess((s) => s.goal)
  const [title, setTitle] = useState('')
  const [minutes, setMinutes] = useState('25')
  const [fav, setFav] = useState(false)
  const [linkGoal, setLinkGoal] = useState(false)
  const [days, setDays] = useState<number[]>([])
  const [time, setTime] = useState('')
  const [habit, setHabit] = useState('')
  const liveList = useLiveHabits()
  const [error, setError] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const n = Number(minutes)
    if (!title.trim()) return setError('العنوان مطلوب')
    if (!Number.isInteger(n) || n < 5 || n > 240) return setError('المدة من 5 إلى 240 دقيقة')
    if ((days.length > 0) !== (time !== '')) return setError('الأيام والوقت معاً، أو بدونهما')
    setError('')
    sess.addPlan({ id: `fp-${Date.now()}`, title: title.trim(), minutes: n, favorite: fav, goal: linkGoal && goalRef ? goalRef : undefined, kind: 'deep' })
    setTitle(''); setMinutes('25'); setFav(false); setLinkGoal(false); setDays([]); setTime(''); setHabit('')
  }
  return (
    <form className="ss-form" onSubmit={submit} noValidate>
      <TextField label="عنوان الخطة" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} error={error === 'العنوان مطلوب' ? error : undefined} />
      <TextField label="الدقائق" type="number" inputMode="numeric" min={5} max={240} value={minutes} onChange={(e) => setMinutes(e.target.value)} hint="من 5 إلى 240" error={error.startsWith('المدة') ? error : undefined} />
      <Chips label="خيارات الخطة">
        <Chip on={fav} onClick={() => setFav(!fav)}>مفضلة</Chip>
        {goalRef && <Chip on={linkGoal} onClick={() => setLinkGoal(!linkGoal)}>ربط بالهدف الحالي</Chip>}
      </Chips>
      <div>
        <span className="field-l" id="days-l">أيام الكتلة <span className="ss-opt">اختياري</span></span>
        <div className="chips" role="group" aria-labelledby="days-l">
          {WEEKDAYS_LONG.map((d, i) => (
            <Chip key={d} on={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>{d}</Chip>
          ))}
        </div>
      </div>
      <TextField label="وقت البدء" type="time" value={time} onChange={(e) => setTime(e.target.value)} hint="مع الأيام: تذكير واحد عند كل كتلة" error={error.startsWith('الأيام') ? error : undefined} />
      <Select id="ss-habit" label="عادة مدة مرتبطة" optional="اختياري" value={habit} onChange={(e) => setHabit(e.target.value)}>
        <option value="">بلا عادة</option>
        {planHabits(liveList).map((h) => <option key={h.code} value={h.code}>{h.title}</option>)}
      </Select>
      <div className="ss-row">
        <Button variant="tonal" icon="check" type="submit" disabled={offline}>حفظ الخطة</Button>
      </div>
    </form>
  )
}

function PlansSection({ offline }: { offline: boolean }) {
  const plans = useSess((s) => s.plans)
  const planId = useSess((s) => s.planId)
  const { pageState } = useMock()
  const list = pageState === 'empty' ? [] : plans
  const templates = (
    <div className="ss-templates" role="group" aria-label="قوالب جاهزة">
      {FOCUS_TEMPLATES_REAL.map((t) => (
        <Button key={t.id} variant="tonal" icon="plus" disabled={offline} onClick={() => sess.addPlan({ id: `${t.id}-${Date.now()}`, title: t.title, minutes: t.minutes, favorite: false, kind: 'deep' })}>
          {`${t.title} · ${minutesWord(t.minutes)}`}
        </Button>
      ))}
    </div>
  )
  return (
    <Card aria-labelledby="plans-h">
      <CardHeader icon="list" hue="foc" title="خطط التركيز" sub="اختيار خطة يملأ المدة والهدف للجلسة التالية" level={2} id="plans-h" />
      <StateFrame
        skeleton={<div className="ss-stack">{[0, 1, 2].map((i) => <Skeleton key={i} h={64} shape="row" />)}</div>}
        empty={{ icon: 'list', hue: 'foc', title: 'لا خطط ولا جلسات بعد', text: 'الخطة تحفظ مدة وهدفاً لجلسة تتكرر، والمفضلة منها تبدأ بلمسة. أسرع بداية: قالب جاهز.', action: templates }}
        errorText="تعذّر تحديث الخطط الآن. هذه آخر نسخة محفوظة."
        offlineText={OFFLINE_PLANS}
      >
        <div className="ss-stack">{list.map((p) => <PlanRow key={p.id} p={p} chosen={p.id === planId} offline={offline} />)}</div>
        <GroupHeader title="قوالب جاهزة" />
        {templates}
        <Disclosure summary="خطة جديدة">
          <NewPlanForm offline={offline} />
        </Disclosure>
      </StateFrame>
    </Card>
  )
}

function BlocksCard() {
  const { pageState } = useMock()
  const empty = pageState === 'empty'
  return (
    <Card aria-labelledby="blocks-h">
      <CardHeader icon="cal" hue="foc" title="الكتل المجدولة" sub="تذكير واحد عند كل كتلة، إلا إن بدأت جلسة قبلها" level={2} id="blocks-h" />
      <StateFrame skeleton={<Skeleton h={100} shape="item" />}>
        {empty ? (
          <div className="ss-emptyline"><p className="t-label">لا كتل مجدولة بعد. الكتلة خطة لها أيام ووقت.</p></div>
        ) : (
          <ul className="ss-blocks">
            {FOCUS_BLOCK_PLANS.map((b) => (
              <li key={b.id}><b><bdi>{b.plan}</bdi></b><span>{`${b.days} · ${b.time} · ${minutesWord(b.minutes)}`}</span></li>
            ))}
          </ul>
        )}
      </StateFrame>
    </Card>
  )
}

function StoppedCard({ offline }: { offline: boolean }) {
  const stopped = useSess((s) => s.stopped)
  const { pageState } = useMock()
  if (!stopped.length || pageState === 'empty' || pageState === 'loading') return null
  return (
    <Card aria-labelledby="stopped-h">
      <CardHeader title="الخطط الموقوفة" sub="لا يُحذف شيء: الموقوفة تعود بـ«تفعيل»" level={2} id="stopped-h" />
      <div className="ss-stack">
        {stopped.map((p) => (
          <div key={p.id} className="ss-plan muted">
            <span className="ss-plan-pick static"><span className="tile t-ink"><Icon name="pause" /></span><span className="grow"><b><bdi>{p.title}</bdi></b><small>{minutesWord(p.minutes)}</small></span></span>
            <Button variant="quiet" size="m" disabled={offline} onClick={() => sess.activatePlan(p.id)} aria-label={`تفعيل ${p.title}`}>تفعيل</Button>
          </div>
        ))}
      </div>
    </Card>
  )
}

/* ---------- the page ---------- */
export default function FocusPage({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const running = useSess((s) => s.focus)
  const shellSession = useStore((s) => s.session)
  const { pageState } = useMock()
  const offline = pageState === 'offline'
  const t = useFocusToday()

  // ?plan= ?goal= from home, goals and the quick access
  useEffect(() => {
    if (query.plan || query.goal) sess.applyQuery(query.plan, query.goal)
  }, [query.plan, query.goal])
  // `&start=1`: a favourite started from elsewhere (the home page's next step, its favourite chips,
  // the morning's save) starts at once, as the favourites do here: one tap (02-ia §3, task 3)
  useEffect(() => {
    if (query.start !== '1') return
    setQuery({ start: undefined })
    const p = getSess().plans.find((x) => x.id === query.plan)
    if (p && !getSess().focus && !getStore().session) sess.startFocus({ minutes: p.minutes, title: p.title, planId: p.id, goal: p.goal })
  }, [query.start, query.plan, setQuery])
  // a running (or unsaved) session owns the screen
  useEffect(() => {
    if (shellSession?.kind === 'focus' && !running) sess.adoptFromShell()
  }, [shellSession, running])
  useEffect(() => {
    if (running) navigate('focus/session')
  }, [running])

  const header = <PageHeader title="التركيز" meta={`اليوم: ${t.minutes} من ${t.target} دقيقة`} />

  if (layout === 'desk') {
    return (
      <>
        {header}
        <div className="ss-grid">
          <div className="ss-col">
            <SessionCard wide />
            <PlansSection offline={offline} />
          </div>
          <div className="ss-col">
            <ScoreCard />
            <HoursCard />
            <BlocksCard />
            <StoppedCard offline={offline} />
          </div>
        </div>
      </>
    )
  }
  if (layout === 'tablet') {
    return (
      <>
        {header}
        <div className="ss-col">
          <SessionCard wide />
          <div className="ss-two">
            <ScoreCard />
            <HoursCard />
          </div>
          <PlansSection offline={offline} />
          <div className="ss-two">
            <BlocksCard />
            <StoppedCard offline={offline} />
          </div>
        </div>
      </>
    )
  }
  return (
    <>
      {header}
      <div className="ss-col">
        <SessionCard wide={false} />
        <ScoreCard />
        <HoursCard />
        <PlansSection offline={offline} />
        <BlocksCard />
        <StoppedCard offline={offline} />
      </div>
    </>
  )
}
