/* التركيز · الجلسة (chrome 'immersive': the session owns the screen, م6). Three states of one screen:
   - running: the ring fills as time passes and the counter sits inside it, with the end time; the
     plant grows (stage 0–4); the ONE prominent action is «إيقاف مؤقت» / «استئناف»; «إنهاء الجلسة» is a
     quiet button that asks for a confirmation in place first; «إخفاء» leaves the screen while the
     session goes on in the shell bar.
   - overflow: past the planned time the counter climbs («+3:12») without blame; «تمديد 5 دقائق» joins.
   - wrap-up: the result in one line, the rating as a written question, «الخطوة التالية», and the ONE
     «حفظ الجلسة»; «حفظ بالمدة المقررة» from 60 minutes past the plan; «تجاهل» with «تراجع».
   Demo entries (index, screenshots): ?demo=run · overflow · wrapup · long. */
import { useEffect, useRef, useState } from 'react'
import { FOCUS_PLANS, GOALS } from '@/data/mock'
import { useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { Banner, Button, Card, Code, GlassButton, Icon, RollingNumber, Ring, Segmented, TextField, minutesWord } from '@/ui'
import { FocusDial } from './FocusDial'
import { EXTEND_MINUTES, OVERFLOW_OFFER_MINUTES, SESSION_CLOCK } from './mock-extra'
import { Plant, SessionTop, useNow, useReducedMotion } from './parts'
import { clockText, plantStage, sess, useSess, wallClock } from './session-store'
import './sessions.css'

const RATINGS = ['1', '2', '3', '4', '5']

function Clock({ seconds, over, still }: { seconds: number; over: boolean; still?: boolean }) {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return (
    <span className="ss-clock n" role="timer" aria-live="off" aria-label={over ? `بعد الوقت المقرر بـ${clockText(seconds)}` : `الباقي ${clockText(seconds)}`}>
      <span className="ltr" aria-hidden="true">
        {over && <span className="plus">+</span>}
        {still ? <span>{m}</span> : <RollingNumber to={m} from={m} mode="roll" trigger="load" duration={0.4} />}
        <span>:{String(s).padStart(2, '0')}</span>
      </span>
    </span>
  )
}

function Running() {
  const run = useSess((s) => s.focus)!
  const { time, pageState } = useMock()
  const reduced = useReducedMotion()
  const paused = !!run.pausedAt
  // a running clock is read each quarter second; under reduced motion each second (the dial still moves once a minute)
  const now = useNow(!paused, reduced ? 1000 : 250)
  const clockNow = run.pausedAt ?? now
  const elapsedSec = Math.max(0, Math.floor((clockNow - run.startedAt) / 1000))
  const plannedSec = run.planned * 60
  const over = elapsedSec >= plannedSec
  const shown = over ? elapsedSec - plannedSec : plannedSec - elapsedSec
  const stage = plantStage(elapsedSec / 60, run.planned)
  const goal = run.goal ? GOALS.find((g) => g.ref === run.goal) : undefined
  // the dial: smooth when motion is allowed, a still picture refreshed each minute when it is not
  const dialElapsed = reduced ? Math.floor(elapsedSec / 60) * 60 : elapsedSec
  const remaining = Math.max(0, 1 - dialElapsed / plannedSec)
  const leftMin = Math.max(0, Math.ceil((plannedSec - elapsedSec) / 60))
  // the mock's wall clock: the moment the page opened is the moment of the toolbar's time of day
  const opened = useRef(Date.now())
  const nowMin = SESSION_CLOCK[time] + (clockNow - opened.current) / 60_000
  const endsAt = wallClock(nowMin + (plannedSec - elapsedSec) / 60)
  const announced = useRef(false)
  const [live, setLive] = useState('')
  useEffect(() => {
    if (over && !announced.current) { announced.current = true; setLive('انتهى الوقت المقرر، والعدّاد يواصل الصعود') }
  }, [over])
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    setLive(paused ? 'الجلسة متوقفة مؤقتاً' : 'عادت الجلسة تعمل')
  }, [paused])
  // «إنهاء الجلسة» asks first, in place: the focus moves to the safe answer, and returns to the button on «متابعة»
  const [confirming, setConfirming] = useState(false)
  const dock = useRef<HTMLDivElement>(null)
  const wasConfirming = useRef(false)
  useEffect(() => {
    if (confirming) dock.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    else if (wasConfirming.current) dock.current?.querySelector<HTMLElement>('.fx-end')?.focus()
    wasConfirming.current = confirming
  }, [confirming])
  const spoken = over ? 'انتهى الوقت المقرر، والعدّاد يعدّ الزيادة' : `الباقي من الجلسة ${minutesWord(leftMin)}${paused ? '، والجلسة متوقفة مؤقتاً' : ''}`
  return (
    <>
      <SessionTop
        title={run.title}
        meta={paused ? 'متوقفة مؤقتاً' : over ? 'بعد الوقت المقرر' : `جلسة تركيز · ${minutesWord(run.planned)}`}
        end={<GlassButton icon="down" label="إخفاء الجلسة، وتبقى في الشريط" onClick={() => navigate('home')} />}
      />
      <div className="ss-run fx-run" data-phase={over ? 'overflow' : 'running'} data-paused={paused ? 'true' : undefined}>
        <FocusDial remaining={remaining} over={over} paused={paused} label={spoken}>
          <Clock seconds={shown} over={over} still={reduced} />
          <span className="cap">{paused ? 'متوقفة مؤقتاً' : over ? 'بعد الوقت المقرر' : `باقٍ من ${minutesWord(run.planned)}`}</span>
        </FocusDial>
        <p className="ss-ends">
          {paused ? <>الوقت متوقف. يعود العدّاد عند الضغط على «استئناف».</> : over ? <>انتهى الوقت المقرر. الجلسة تُحفظ بمدتها الفعلية.</> : <>تنتهي عند <span className="n">{endsAt}</span></>}
        </p>
        <div className="ss-plantline">
          <Plant stage={stage} size={56} />
          <span>{`النبتة: المرحلة ${stage} من 4`}<small>تكبر مع الوقت، وتبقى عند التوقف</small></span>
        </div>
        {goal && <p className="ss-line center"><Icon name="target" size="s" /><span>الهدف المرتبط: <bdi>{goal.title}</bdi> · <Code>{goal.outcome}</Code></span></p>}
        <p className="sr" role="status">{live}</p>
        {pageState === 'offline' && <Banner tone="off">بلا اتصال: الجلسة تعمل، وتُحفظ على هذا الجهاز حتى يعود الاتصال.</Banner>}
      </div>
      <div className={confirming ? 'fx-dock glass confirming' : 'fx-dock glass'} role="group" aria-label="التحكم بالجلسة" ref={dock} onKeyDown={(e) => { if (confirming && e.key === 'Escape') { e.stopPropagation(); setConfirming(false) } }}>
        {confirming ? (
          <>
            <p className="fx-confirm" role="status"><b>إنهاء الجلسة الآن؟</b><span>تُحفظ الجلسة بمدتها حتى هذه اللحظة، وتُختم في الشاشة التالية.</span></p>
            <Button variant="primary" icon="play" className="fx-btn" data-autofocus onClick={() => setConfirming(false)}>متابعة الجلسة</Button>
            <Button variant="tonal" icon="stop" className="fx-btn fx-end" onClick={() => sess.endFocus()}>نعم، إنهاء</Button>
          </>
        ) : (
          <>
            <Button variant="primary" icon={paused ? 'play' : 'pause'} className="fx-btn" onClick={() => (paused ? sess.resumeFocus() : sess.pauseFocus())}>{paused ? 'استئناف' : 'إيقاف مؤقت'}</Button>
            {over && <Button variant="tonal" icon="plus" className="fx-btn" onClick={() => sess.extend()}>{`تمديد ${minutesWord(EXTEND_MINUTES, 'acc')}`}</Button>}
            <Button variant="quiet" icon="stop" className="fx-btn fx-end" onClick={() => setConfirming(true)}>إنهاء الجلسة</Button>
          </>
        )}
      </div>
    </>
  )
}

function Wrapup() {
  const run = useSess((s) => s.focus)!
  const layout = useLayout()
  const { pageState } = useMock()
  const [rating, setRating] = useState('')
  const [next, setNext] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const elapsed = ((run.endedAt ?? Date.now()) - run.startedAt) / 60_000
  const recorded = Math.round(elapsed)
  const stage = plantStage(elapsed, run.planned)
  const pastPlanned = elapsed - run.planned > OVERFLOW_OFFER_MINUTES
  const save = (atPlanned?: boolean) => {
    sess.saveFocus({ rating: rating ? Number(rating) : null, next, atPlanned })
    navigate('focus')
  }
  return (
    <>
      <SessionTop title="انتهت الجلسة" meta={run.title} />
      <div className="ss-run wrap">
        <div className="ss-result">
          <div className="ss-ringwrap">
            <Ring value={Math.min(100, (elapsed / run.planned) * 100)} hue="foc" size={layout === 'phone' ? 150 : 170}>
              <span className="n ss-ring-n sm">{recorded}</span>
              <span className="cap">دقيقة</span>
            </Ring>
          </div>
          <div className="ss-result-t">
            <b>{`سُجّلت ${minutesWord(recorded)}`}</b>
            <span>{`المقرر ${minutesWord(run.planned)}${recorded > run.planned ? ' · والزيادة تُحسب' : ''}`}</span>
            <span className="ss-plantline inline"><Plant stage={stage} size={44} />{`النبتة في المرحلة ${stage} من 4`}</span>
          </div>
        </div>
        <Card className="ss-wrapcard">
          <h2 className="ss-q" tabIndex={-1} ref={heading} id="rate-h">كيف كان التركيز في هذه الجلسة؟</h2>
          <Segmented label="تقييم التركيز من 1 إلى 5" value={rating} onChange={setRating} options={RATINGS.map((r) => ({ id: r, label: r }))} />
          <p className="ss-note ss-scale"><span>1 أقل تركيزاً</span><span>5 أكثر تركيزاً</span></p>
          <TextField label="الخطوة التالية" hint="اختياري · جملة واحدة لما بعد هذه الجلسة" value={next} maxLength={500} onChange={(e) => setNext(e.target.value)} />
        </Card>
        {pageState === 'offline' && <Banner tone="off">بلا اتصال: «حفظ الجلسة» يحفظها على هذا الجهاز، وتُرسل عند عودة الاتصال.</Banner>}
        <div className="ss-actions">
          <Button variant="primary" icon="check" wide onClick={() => save()}>حفظ الجلسة</Button>
          {pastPlanned && (
            <>
              <Button variant="tonal" wide onClick={() => save(true)}>{`حفظ بالمدة المقررة (${minutesWord(run.planned)})`}</Button>
              <p className="ss-note center">{`مضى أكثر من ${OVERFLOW_OFFER_MINUTES} دقيقة على الوقت المقرر: يمكن حفظ الجلسة بالمدة المقررة.`}</p>
            </>
          )}
          <Button variant="quiet" icon="x" onClick={() => { sess.discardFocus(); navigate('focus') }}>تجاهل الجلسة</Button>
        </div>
      </div>
    </>
  )
}

function NoSession() {
  return (
    <>
      <SessionTop title="لا جلسة جارية" />
      <div className="ss-run">
        <p className="ss-note center">الجلسة تبدأ من صفحة التركيز: مدة أو خطة أو مفضلة.</p>
        <div className="ss-actions"><Button variant="primary" icon="timer" wide to="focus">إلى التركيز</Button></div>
      </div>
    </>
  )
}

export default function FocusSession({ query, setQuery }: PageProps) {
  const run = useSess((s) => s.focus)
  const shellSession = useStore((s) => s.session)

  // demo entries: a session at a chosen moment
  useEffect(() => {
    const d = query.demo
    if (!d) return
    apply(d)
  }, [query.demo, setQuery])
  function apply(d: string) {
    const fav = FOCUS_PLANS[0]
    const base = { minutes: fav.minutes, title: fav.title, planId: fav.id, goal: fav.goal }
    if (d === 'run') sess.startFocusAt({ ...base, minutes: 25, elapsedMin: 7.3 })
    if (d === 'overflow') sess.startFocusAt({ ...base, minutes: 25, elapsedMin: 28.2 })
    if (d === 'wrapup') sess.startFocusAt({ ...base, minutes: 25, elapsedMin: 27.4, ended: true })
    if (d === 'long') sess.startFocusAt({ ...base, minutes: 25, elapsedMin: 95, ended: true })
    setQuery({ demo: undefined })
  }
  // the toolbar's session switch, or the shell stopped it
  useEffect(() => {
    if (shellSession?.kind === 'focus' && !run) sess.adoptFromShell()
    if (!shellSession && run && !run.endedAt) {
      // stopped from the toolbar past the planned time: the wrap-up, not a lost session
      if (Date.now() - run.startedAt >= run.planned * 60_000) sess.endFocus()
      else sess.dropFocus()
    }
  }, [shellSession, run])

  return (
    <div className="ss-immersive ss-fx">
      <div className={run && !run.endedAt ? 'fx-col run' : 'fx-col'}>
        {!run ? <NoSession /> : run.endedAt ? <Wrapup /> : <Running />}
      </div>
    </div>
  )
}
