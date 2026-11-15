/* التنفّس · الجلسة (chrome 'immersive', the teal aurora): after «بدء» the switcher, the bar and the
   styles go — the session owns the screen, with a round glass button at the top to stop (the board).
   The orb grows through the inhale and shrinks through the exhale at the style's real ratio and the
   chosen rate; the phase is said in words too, so under reduced motion the still orb loses nothing.
   At the planned length (or on «إنهاء») the one question follows: three answers and «تجاوز».
   Demo entries: ?demo=run (a fresh session with the current choice) · ?demo=checkin. */
import { useEffect, useRef } from 'react'
import { BREATH_CHECKIN, BREATH_SAFETY } from '@/data/mock'
import { useStore } from '@/data/store'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { Banner, BreathOrb, Button, Card } from '@/ui'
import { useMock } from '@/mock/state'
import { cycleOf } from './mock-extra'
import { patternOf } from './BreathPage'
import { SessionTop, useNow, useReducedMotion } from './parts'
import { clockText, sess, useSess } from './session-store'
import './sessions.css'

const sec = (n: number) => `${Math.round(n * 10) / 10} ث`
const minutesWord = (n: number) => (n === 1 ? 'دقيقة واحدة' : n === 2 ? 'دقيقتان' : n <= 10 ? `${n} دقائق` : `${n} دقيقة`)

function Running() {
  const run = useSess((s) => s.breath)!
  const reduced = useReducedMotion()
  const now = useNow(true, 100)
  const p = patternOf(run.pattern)
  const c = cycleOf(p, run.rate)
  const elapsed = Math.max(0, (now - run.startedAt) / 1000)
  const planned = run.minutes * 60
  const breaths = Math.floor(elapsed / c.length + 1e-9)
  const within = elapsed - breaths * c.length
  const inhale = within < c.inhale
  // the orb's animation starts where the session is, so the words and the orb agree
  const delay = useRef(-(((Date.now() - run.startedAt) / 1000) % c.length))
  const ended = useRef(false)
  useEffect(() => {
    if (!ended.current && elapsed >= planned) { ended.current = true; sess.endBreath(planned * 1000) }
  })
  const stop = () => { if (!ended.current) { ended.current = true; sess.endBreath(Date.now() - run.startedAt) } }
  return (
    <>
      <SessionTop title={p.title} meta={`${run.rate} أنفاس في الدقيقة · ${minutesWord(run.minutes)}`} onStop={stop} stopLabel="إنهاء الجلسة" />
      <div className="ss-run breath">
        <div className="ss-orbwrap live" style={{ ['--ss-delay' as string]: `${delay.current}s` }}>
          <BreathOrb live big method={{ inhale: p.inhale, exhale: p.exhale, perMinute: run.rate }} label={reduced ? 'كرة التنفّس ثابتة: الحركة مخففة، والمرحلة مكتوبة تحتها' : 'كرة التنفّس: تكبر مع الشهيق وتصغر مع الزفير'} />
        </div>
        <p className="ss-phase">
          <b>{inhale ? 'شهيق' : 'زفير'}</b>
          <span className="n-mix">{inhale ? sec(c.inhale) : sec(c.exhale)}</span>
        </p>
        <div className="ss-runstats">
          <span>المتبقي <b className="n ltr">{clockText(Math.ceil(planned - elapsed))}</b></span>
          <span>الأنفاس <b className="n">{breaths}</b></span>
        </div>
        <p className="safety center">{BREATH_SAFETY}</p>
      </div>
    </>
  )
}

function Checkin() {
  const ci = useSess((s) => s.checkin)!
  const { pageState } = useMock()
  const p = patternOf(ci.pattern)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const done = ci.seconds >= ci.planned
  const answer = (f: string | null) => { sess.answer(f); navigate('breath') }
  return (
    <>
      <SessionTop title="بعد الجلسة" meta={done ? `${p.title} · ${minutesWord(ci.planned / 60)} كاملة` : `${p.title} · ${clockText(ci.seconds)} من ${minutesWord(ci.planned / 60)}، لم تكتمل`} />
      <div className="ss-run breath">
        <div className="ss-orbwrap small"><BreathOrb /></div>
        <Card className="ss-wrapcard">
          <h2 className="ss-q" tabIndex={-1} ref={heading} id="ci-h">{BREATH_CHECKIN.question}</h2>
          <div className="ss-answers" role="group" aria-labelledby="ci-h">
            {BREATH_CHECKIN.options.map((o) => (
              <Button key={o} variant="tonal" wide onClick={() => answer(o)}>{o}</Button>
            ))}
          </div>
          <p className="ss-note center">ملاحظة لك عن هذه الجلسة، لا قياس لشيء. تُحفظ مع الجلسة.</p>
          {pageState === 'offline' && <Banner tone="off">بلا اتصال: الجلسة وجوابها يُحفظان على هذا الجهاز، ويُرسلان عند عودة الاتصال.</Banner>}
          <div className="ss-row center"><Button variant="quiet" onClick={() => answer(null)}>تجاوز السؤال</Button></div>
        </Card>
      </div>
    </>
  )
}

function NoSession() {
  return (
    <>
      <SessionTop title="لا جلسة جارية" />
      <div className="ss-run breath">
        <p className="ss-note center">الجلسة تبدأ من صفحة التنفّس: أسلوب ومدة، ثم «بدء».</p>
        <div className="ss-actions"><Button variant="primary" icon="wind" wide to="breath">إلى التنفّس</Button></div>
      </div>
    </>
  )
}

export default function BreathSession({ query, setQuery }: PageProps) {
  const run = useSess((s) => s.breath)
  const checkin = useSess((s) => s.checkin)
  const shellSession = useStore((s) => s.session)
  useEffect(() => {
    const d = query.demo
    if (!d) return
    // after the shell's first effects (it syncs the session with the mock toolbar on mount)
    const t = window.setTimeout(() => {
      if (d === 'run') sess.startBreath()
      if (d === 'checkin') sess.demoCheckin()
      setQuery({ demo: undefined })
    }, 0)
    return () => window.clearTimeout(t)
  }, [query.demo, setQuery])
  // the shell bar was stopped elsewhere (the toolbar): the session ends as on «إنهاء»
  useEffect(() => {
    if (run && !shellSession) sess.endBreath(Date.now() - run.startedAt)
  }, [shellSession, run])
  return <div className="ss-immersive breath">{run ? <Running /> : checkin ? <Checkin /> : <NoSession />}</div>
}
