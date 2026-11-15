/* التأمل · الجلسة (features round, N6; research §4.4–4.5), chrome 'immersive', no aurora. Three steps:
   - the settling: 10 seconds counted down, the posture line, «بدء الآن»; the minutes have not started;
   - the session: the time left as a huge rounded numeral, the time spent under it, the «still line»
     filling from the start side (right) with a tick for each interval bell, one ripple only when a bell
     rings (two at the end), the fixed cue line, and the round glass «إنهاء». No orb, no inhale or
     exhale word, no pause;
   - the one question after it (three answers, the third shows the calm safety note), then the whole
     minutes go to the habit (addMinutes) and the page goes back to the idle screen.
   The bells are not this page's: their sound is placed ahead on the audio clock at «بدء» (meditate-bell.ts)
   and the store's clock marks them on screen (session-store.ts), so a hidden tab or another page loses
   nothing. This page only draws what the store says.
   Demo entries: ?demo=settle · ?demo=run (2:18 into ten minutes with the half bell) · ?demo=checkin ·
   ?demo=checkin-hard (the third answer chosen). */
import { useEffect, useRef, useState } from 'react'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { Banner, Button, Card, GlassButton, Icon, countWord, cx, minutesWord, useReducedMotion } from '@/ui'
import { StepIcon } from './MeditateGuide'
import { BELL_WORD, MEDITATE_CHECKIN, MEDITATE_CUE, MEDITATE_HARD, MEDITATE_POSTURE, bellMarks, type MeditateBell } from './meditate-extra'
import { bell } from './meditate-bell'
import { StillLine } from './meditate-parts'
import { SessionTop, useNow } from './parts'
import { MEDITATE_END_PAUSE_MS, clockText, meditateMeta, sess, useSess } from './session-store'
import './sessions.css'

/** The sound button of the session head: the shared round glass button's look, a toggle. */
function SoundToggle() {
  const sound = useSess((s) => s.meditateChoice.sound)
  return (
    // the shared glass toggle (pressed = sound on); the bell is crossed out when the sound is off
    <GlassButton
      icon={sound ? 'bell' : 'bell-off'}
      label="صوت الجرس"
      pressed={sound}
      className={cx('mt-mute', !sound && 'off')}
      onClick={() => { if (!sound) bell.unlock(); sess.setMeditate({ sound: !sound }) }}
    />
  )
}

const settleWords = (left: number) => `تبدأ الجلسة بعد ${countWord(left, 'ثانية')}`

function nextBellText(elapsed: number, marks: number[], bellChoice: MeditateBell, total: number) {
  if (bellChoice === 'none') return BELL_WORD.none
  const next = marks.find((t) => t > elapsed)
  if (next === undefined) return elapsed < total ? 'جرس عند النهاية' : ''
  return `الجرس التالي بعد ${clockText(Math.ceil(next - elapsed))}`
}

/* ---------- the settling and the session ---------- */
function Live() {
  const run = useSess((s) => s.meditate)!
  const fx = useSess((s) => s.meditateFx)
  const reduced = useReducedMotion()
  const now = useNow(true, 250)
  const total = run.minutes * 60
  const marks = bellMarks(run.minutes, run.bell)
  const elapsed = (now - run.startedAt) / 1000
  const settling = elapsed < 0
  const shown = fx.ending ? total : Math.max(0, Math.min(total, Math.floor(elapsed)))
  // a ripple is drawn while it spreads (not replayed when the page is opened again later)
  const rippleKey = !reduced && fx.rippleAt && now - fx.rippleAt < MEDITATE_END_PAUSE_MS ? fx.rippleAt : 0

  const stop = () => {
    if (fx.ending) return
    const ms = Date.now() - run.startedAt
    sess.endMeditate(ms)
    if (ms < 60_000) navigate('meditate')
  }
  const meta = meditateMeta(run.minutes, run.bell)
  const lineLabel = settling ? `الجلسة لم تبدأ بعد: ${meta}` : `مضى ${Math.round((shown / total) * 100)}% من الجلسة`

  if (settling) {
    const left = Math.max(1, Math.ceil(-elapsed))
    return (
      <>
        <SessionTop title="التهيئة" meta={meta} onStop={stop} stopLabel="إنهاء الجلسة" end={<SoundToggle />} />
        <div className="ss-run mt-run settle" data-bells={fx.done.length}>
          <StepIcon id="seat" size={72} className="mt-mark" />
          <p className="mt-clock n ltr" aria-hidden="true">{left}</p>
          <p className="mt-sub">{settleWords(left)}</p>
          <p className="mt-posture">{MEDITATE_POSTURE}</p>
          <StillLine p={0} marks={marks.map((t) => t / total)} label={lineLabel} />
          <Button variant="quiet" icon="play" onClick={() => { bell.unlock(); sess.beginMeditateNow() }}>بدء الآن</Button>
        </div>
      </>
    )
  }
  return (
    <>
      <SessionTop title="تأمل" meta={meta} onStop={stop} stopLabel="إنهاء الجلسة" end={<SoundToggle />} />
      <div className="ss-run mt-run" data-bells={fx.done.length} data-ending={fx.ending || undefined}>
        <p className="mt-clock n ltr" role="timer" aria-label={`المتبقي ${clockText(total - shown)}`}>{clockText(total - shown)}</p>
        <p className="mt-sub">مضى <span className="n ltr">{clockText(shown)}</span></p>
        <StillLine p={shown / total} marks={marks.map((t) => t / total)} live rippleKey={rippleKey} double={fx.double} label={lineLabel} />
        <p className="mt-next">{fx.ending ? 'انتهت الجلسة' : nextBellText(elapsed, marks, run.bell, total)}</p>
        <p className="mt-cue">{MEDITATE_CUE}</p>
      </div>
    </>
  )
}

/* ---------- after the session: one question ---------- */
function Checkin({ startHard }: { startHard: boolean }) {
  const ci = useSess((s) => s.meditateCheckin)!
  const { pageState } = useMock()
  const [hard, setHard] = useState(startHard)
  const heading = useRef<HTMLHeadingElement>(null)
  const hardRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => { (startHard ? hardRef : heading).current?.focus() }, [startHard])
  const full = ci.seconds >= ci.minutes * 60
  const answer = (a: string | null) => { sess.answerMeditate(a); navigate('meditate') }
  const meta = full ? `${minutesWord(ci.minutes)} كاملة` : `${clockText(ci.seconds)} من ${minutesWord(ci.minutes)}، لم تكتمل`
  return (
    <>
      <SessionTop title="بعد الجلسة" meta={meta} />
      <div className="ss-run mt-run">
        <StepIcon id="seat" size={72} className="mt-mark" />
        <p className="mt-cue">{MEDITATE_CHECKIN.normal}</p>
        <Card className="ss-wrapcard">
          {hard ? (
            <>
              <h2 className="ss-q" id="ci-h">{MEDITATE_CHECKIN.question}</h2>
              <p className="mt-hard-a"><Icon name="check" size="s" />{MEDITATE_HARD}</p>
              <p className="mt-hard" tabIndex={-1} ref={hardRef}>{MEDITATE_CHECKIN.hard}</p>
              <Button variant="primary" wide onClick={() => answer(MEDITATE_HARD)}>حفظ الجلسة</Button>
              <div className="ss-row center"><Button variant="quiet" onClick={() => { setHard(false); requestAnimationFrame(() => heading.current?.focus()) }}>تغيير الجواب</Button></div>
            </>
          ) : (
            <>
              <h2 className="ss-q" tabIndex={-1} ref={heading} id="ci-h">{MEDITATE_CHECKIN.question}</h2>
              <div className="ss-answers" role="group" aria-labelledby="ci-h">
                {MEDITATE_CHECKIN.options.map((o) => (
                  <Button key={o} variant="tonal" wide onClick={() => {
                    if (o === MEDITATE_HARD) { setHard(true); requestAnimationFrame(() => hardRef.current?.focus()) } else answer(o)
                  }}>{o}</Button>
                ))}
              </div>
              <p className="ss-note">{MEDITATE_CHECKIN.note}</p>
              <div className="ss-row center"><Button variant="quiet" onClick={() => answer(null)}>{MEDITATE_CHECKIN.skip}</Button></div>
            </>
          )}
          {pageState === 'offline' && <Banner tone="off">{MEDITATE_CHECKIN.offline}</Banner>}
        </Card>
      </div>
    </>
  )
}

function NoSession() {
  return (
    <>
      <SessionTop title="لا جلسة جارية" />
      <div className="ss-run mt-run">
        <StepIcon id="seat" size={72} className="mt-mark" />
        <p className="ss-note center">الجلسة تبدأ من صفحة التأمل: اختيار المدة ثم «بدء التأمل».</p>
        <div className="ss-actions"><Button variant="primary" icon="seated" wide to="meditate">إلى التأمل</Button></div>
      </div>
    </>
  )
}

export default function MeditateSession({ query, setQuery }: PageProps) {
  const run = useSess((s) => s.meditate)
  const checkin = useSess((s) => s.meditateCheckin)
  const [startHard] = useState(query.demo === 'checkin-hard')
  useEffect(() => {
    const d = query.demo
    if (!d) return
    if (d === 'settle') { sess.setMeditate({ minutes: 10, bell: 'half' }); sess.startMeditate({ settleLeft: 7 }) }
    if (d === 'run') { sess.setMeditate({ minutes: 10, bell: 'half' }); sess.startMeditate({ elapsed: 138 }) }
    if (d === 'checkin' || d === 'checkin-hard') sess.demoMeditateCheckin()
    setQuery({ demo: undefined })
  }, [query.demo, setQuery])
  return (
    <div className="ss-immersive mt-immersive">
      {run ? <Live key={run.createdAt} /> : checkin ? <Checkin startHard={startHard} /> : <NoSession />}
    </div>
  )
}
