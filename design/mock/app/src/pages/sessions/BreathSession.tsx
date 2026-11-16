/* التنفّس · الجلسة (chrome 'immersive', the teal aurora): after «بدء» the switcher, the bar and the
   methods go — the session owns the screen, with a round glass button at the top to stop (the board),
   always in view. The orb follows the phases of the method with their real seconds: it grows through
   the inhale (cyclic sighing: most of the way, then the short second inhale tops it up), rests through a
   hold, shrinks through the exhale. The phase is said in words and counted
   in seconds too, so under reduced motion the still orb loses nothing. The session is whole cycles of
   the method (30, 23, 25, 19 or 16), so it ends at the end of an exhale or a hold, never in the middle of a
   phase; then the one question follows: three answers and «تجاوز».
   Demo entries: ?demo=run (a fresh session with the current choice) · ?demo=hold (the 4-7-8 inside its
   hold) · ?demo=sigh (cyclic sighing inside its short second inhale) · ?demo=checkin · ?demo=early (the question after a session stopped before its end). */
import { useEffect, useRef, useState } from 'react'
import { BREATH_CHECKIN, BREATH_SAFETY, BREATH_SAFETY_HOLD } from '@/data/mock'
import { useStore } from '@/data/store'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { Banner, BreathOrb, Button, Card, countWord, useReducedMotion } from '@/ui'
import { useMock } from '@/mock/state'
import { cycleSeconds, phaseAt, plannedSeconds } from './mock-extra'
import { lengthText, patternOf } from './BreathPage'
import { PacedOrb, SessionTop, useNow } from './parts'
import { clockText, sess, useSess } from './session-store'
import './sessions.css'

function Running() {
  const run = useSess((s) => s.breath)!
  const reduced = useReducedMotion()
  const now = useNow(true, 100)
  const p = patternOf(run.pattern)
  const len = cycleSeconds(p)
  const planned = plannedSeconds(p)
  const elapsed = Math.max(0, (now - run.startedAt) / 1000)
  const at = phaseAt(p, elapsed)
  const holding = at.phase.kind === 'holdIn' || at.phase.kind === 'holdOut'
  // the orb's animation starts where the session is, so the words and the orb agree
  const [delay] = useState(() => ((Date.now() - run.startedAt) / 1000) % len)
  const ended = useRef(false)
  useEffect(() => {
    if (!ended.current && elapsed >= planned) { ended.current = true; sess.endBreath(planned * 1000) }
  })
  const stop = () => { if (!ended.current) { ended.current = true; sess.endBreath(Date.now() - run.startedAt) } }
  const orbLabel = reduced
    ? 'كرة التنفّس ثابتة: الحركة مخففة، والمرحلة والثواني مكتوبتان تحتها'
    : `كرة التنفّس: تكبر مع الشهيق${p.inhale2 ? ' وتكتمل مع الشهيق القصير' : ''} وتصغر مع الزفير${p.holds ? '، وتثبت في الحبس' : ''}`
  return (
    <>
      <SessionTop title={p.title} meta={lengthText(p)} onStop={stop} stopLabel="إنهاء الجلسة" />
      <div className="ss-run breath">
        <div className="ss-orbwrap live">
          <PacedOrb pattern={p} live={!reduced} big delay={delay} holding={holding} label={orbLabel} />
        </div>
        <p className="ss-phase" data-phase={at.phase.kind}>
          <b aria-live="polite" aria-atomic="true">{at.phase.word}</b>
          <span className="ss-count n ltr" role="timer" aria-label={countWord(at.left, 'ثانية')}>{at.left}</span>
        </p>
        <div className="ss-runstats">
          <span>المتبقي <b className="n ltr">{clockText(Math.ceil(planned - elapsed))}</b></span>
          <span>الدورة <b className="n">{at.cycle}</b> من <b className="n">{p.cycles}</b></span>
        </div>
        <p className="safety center">{p.holds ? BREATH_SAFETY_HOLD : BREATH_SAFETY}</p>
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
      <SessionTop title="بعد الجلسة" meta={done ? `${p.title} · ${countWord(p.cycles, 'دورة')} كاملة · ${clockText(ci.seconds)} د` : `${p.title} · ${clockText(ci.seconds)} من ${clockText(ci.planned)} د، لم تكتمل`} />
      <div className="ss-run breath">
        <div className="ss-orbwrap small"><BreathOrb /></div>
        <Card className="ss-wrapcard">
          <h2 className="ss-q" tabIndex={-1} ref={heading} id="ci-h">{BREATH_CHECKIN.question}</h2>
          <div className="ss-answers" role="group" aria-labelledby="ci-h">
            {BREATH_CHECKIN.options.map((o) => (
              <Button key={o} variant="tonal" wide onClick={() => answer(o)}>{o}</Button>
            ))}
          </div>
          <p className="ss-note center">ملاحظة شخصية عن هذه الجلسة، لا قياس لشيء. تُحفظ مع الجلسة.</p>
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
        <p className="ss-note center">الجلسة تبدأ من صفحة التنفّس: اختيار أسلوب ثم «بدء».</p>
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
    if (d === 'run') sess.startBreath()
    if (d === 'hold') sess.startBreath({ pattern: 'four-seven-eight', elapsed: 4.3 })
    if (d === 'sigh') sess.startBreath({ pattern: 'cyclic-sigh', elapsed: 4.3 })
    if (d === 'checkin') sess.demoCheckin()
    if (d === 'early') sess.demoCheckin(true)
    setQuery({ demo: undefined })
  }, [query.demo, setQuery])
  // the shell bar was stopped elsewhere (the toolbar): the session ends as on «إنهاء»
  useEffect(() => {
    if (run && !shellSession) sess.endBreath(Date.now() - run.startedAt)
  }, [shellSession, run])
  // the stop button is sticky; once the page has scrolled, its header takes the page surface so the content does not run through it
  const root = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    const sc = root.current?.closest('.app-scroll')
    if (!sc) return
    // the shell scrolls .app-scroll; in the tall mode (screenshots, data-tall) the window scrolls instead
    const on = () => setStuck(sc.scrollTop > 4 || (root.current?.getBoundingClientRect().top ?? 0) < -4)
    on()
    sc.addEventListener('scroll', on, { passive: true })
    window.addEventListener('scroll', on, { passive: true })
    return () => { sc.removeEventListener('scroll', on); window.removeEventListener('scroll', on) }
  }, [])
  return <div ref={root} className="ss-immersive breath" data-stuck={stuck ? 'true' : undefined}>{run ? <Running /> : checkin ? <Checkin /> : <NoSession />}</div>
}
