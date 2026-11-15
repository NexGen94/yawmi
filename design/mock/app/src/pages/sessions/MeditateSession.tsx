/* التأمل · الجلسة (features round, N6; research §4.4–4.5), chrome 'immersive', no aurora. Three steps:
   - the settling: 10 seconds counted down, the posture line, «بدء الآن»; the minutes have not started;
   - the session: the time left as a huge rounded numeral, the time spent under it, the «still line»
     filling from the start side (right) with a tick for each interval bell, one ripple only when a bell
     rings, the fixed cue line, and the round glass «إنهاء». No orb, no inhale or exhale word, no pause;
   - the one question after it (three answers, the third shows the calm safety note), then the whole
     minutes go to the habit (addMinutes) and the page goes back to the idle screen.
   The bell is a short real tone made in the browser (Web Audio, R14): the context is created from the
   «بدء» click (`bell.unlock()`), and every call is wrapped so a browser without audio stays silent and
   never throws. Muted, the ripple and a vibration (phone) remain.
   Demo entries: ?demo=settle · ?demo=run (2:18 into ten minutes with the half bell) · ?demo=checkin ·
   ?demo=checkin-hard (the third answer chosen). */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useStore } from '@/data/store'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { Banner, Button, Card, Icon, announce, countWord, cx, minutesWord, useReducedMotion } from '@/ui'
import { StepIcon } from './MeditateGuide'
import { BELL_WORD, MEDITATE_CHECKIN, MEDITATE_CUE, MEDITATE_HARD, MEDITATE_POSTURE, bellMarks, type MeditateBell } from './meditate-extra'
import { SessionTop, useNow } from './parts'
import { clockText, meditateMeta, sess, useSess } from './session-store'
import './sessions.css'

/* ---------- the bell (Web Audio) ---------- */
type AudioCtor = typeof AudioContext
let ctx: AudioContext | null = null
function tone(at: number) {
  const c = ctx!
  const out = c.createGain()
  out.gain.value = 0.42
  out.connect(c.destination)
  // a small bowl: a fundamental and three inharmonic partials, each fading at its own pace
  const partials: [number, number, number][] = [[1, 0.5, 3.2], [2.0, 0.2, 2.2], [2.76, 0.12, 1.6], [5.4, 0.05, 0.9]]
  for (const [ratio, gain, decay] of partials) {
    const o = c.createOscillator()
    const g = c.createGain()
    o.type = 'sine'
    o.frequency.value = 392 * ratio
    g.gain.setValueAtTime(0.0001, at)
    g.gain.exponentialRampToValueAtTime(gain, at + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay)
    o.connect(g)
    g.connect(out)
    o.start(at)
    o.stop(at + decay + 0.05)
  }
}
export const bell = {
  /** Called from the user's click («بدء التأمل», «بدء الآن», the sound button): creates or resumes the
   *  audio context, which browsers allow only after a gesture. */
  unlock() {
    try {
      const C: AudioCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext
      if (!C) return
      if (!ctx) ctx = new C()
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    } catch {
      ctx = null
    }
  },
  /** One stroke of the bell, or two a second apart (the end). Silent when audio is unavailable. */
  ring(times = 1) {
    try {
      if (!ctx || ctx.state === 'closed') return
      const t0 = ctx.currentTime + 0.02
      for (let i = 0; i < times; i++) tone(t0 + i)
    } catch {
      /* no audio: the ripple and the words carry the bell */
    }
  },
}
function vibrate(pattern: number | number[]) {
  try { navigator.vibrate?.(pattern) } catch { /* not supported */ }
}

/* ---------- the still line ---------- */
/** A thin line that fills from the start side (right) by the share of the session spent, with a tick
 *  for each interval bell (passed ticks take the teal); a soft oval glow sits at the edge while it runs,
 *  and one ripple spreads from it when a bell rings (two at the end). The glow is an oval, never a
 *  circle, so it never recalls the breathing orb. */
export function StillLine({ p, marks, live, ripple, double, label }: { p: number; marks: number[]; live?: boolean; ripple?: number; double?: boolean; label: string }) {
  const style = { ['--p' as string]: Math.max(0, Math.min(1, p)) } as CSSProperties
  return (
    <div className={cx('mt-line', live && 'live')} style={style} role="img" aria-label={label}>
      <span className="mt-track" />
      <span className="mt-fill" />
      {marks.map((m) => <i key={m} className={cx('mt-tick', p >= m && 'on')} style={{ ['--at' as string]: m } as CSSProperties} />)}
      {live && <span className="mt-head" />}
      {ripple ? <span key={ripple} className={cx('mt-ripple', double && 'double')} /> : null}
    </div>
  )
}

/** The sound button of the session head: the shared round glass button's look, a toggle. */
function SoundToggle() {
  const sound = useSess((s) => s.meditateChoice.sound)
  return (
    <button
      type="button"
      className={cx('gbtn glass mt-mute', !sound && 'off')}
      aria-pressed={sound}
      aria-label="صوت الجرس"
      title={sound ? 'صوت الجرس مفعّل' : 'صوت الجرس متوقف'}
      onClick={() => { if (!sound) bell.unlock(); sess.setMeditate({ sound: !sound }) }}
    >
      <Icon name="bell" />
    </button>
  )
}

/** The bells already handled, per session (keyed by its «بدء» time): kept outside the component, so
 *  leaving the screen and coming back (the shell bar's «عودة») never rings a bell twice. */
const bellLog = new Map<number, { done: Set<number>; rung: number }>()
function bellsOf(createdAt: number) {
  let b = bellLog.get(createdAt)
  if (!b) { b = { done: new Set(), rung: 0 }; bellLog.set(createdAt, b) }
  return b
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
  const sound = useSess((s) => s.meditateChoice.sound)
  const reduced = useReducedMotion()
  const now = useNow(true, 250)
  const total = run.minutes * 60
  const marks = bellMarks(run.minutes, run.bell)
  const elapsed = (now - run.startedAt) / 1000
  const settling = elapsed < 0
  const shown = Math.max(0, Math.min(total, Math.floor(elapsed)))
  const [ripple, setRipple] = useState(0)
  const [double, setDouble] = useState(false)
  const log = bellsOf(run.createdAt)
  const [rung, setRung] = useState(log.rung)
  const ended = useRef(false)

  // the bells: the start (0), each interval mark, the end. A bell passed more than 2 s ago (a demo
  // entry that starts inside the session) is marked without ringing.
  useEffect(() => {
    if (settling || ended.current) return
    const due = [0, ...marks, total].filter((t) => t <= elapsed && !log.done.has(t))
    if (!due.length) return
    due.forEach((t) => log.done.add(t))
    const fresh = due.filter((t) => elapsed - t < 2)
    const isEnd = due.includes(total)
    if (fresh.length) {
      if (sound) bell.ring(isEnd ? 2 : 1)
      vibrate(isEnd ? [120, 900, 120] : 120)
      if (!reduced) { setDouble(isEnd); setRipple((r) => r + 1) }
      log.rung += 1
      setRung(log.rung)
      announce(isEnd ? 'رنّ الجرس. انتهت الجلسة' : 'رنّ الجرس')
    }
    if (isEnd) {
      ended.current = true
      window.setTimeout(() => sess.endMeditate(total * 1000), 1500)
    }
  })

  const stop = () => {
    if (ended.current) return
    ended.current = true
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
        <div className="ss-run mt-run settle" data-bells={rung}>
          <StepIcon id="seat" size={72} className="mt-mark" />
          <p className="mt-clock n ltr" role="timer" aria-label={settleWords(left)}>{left}</p>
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
      <div className="ss-run mt-run" data-bells={rung}>
        <p className="mt-clock n ltr" role="timer" aria-label={`المتبقي ${clockText(total - shown)}`}>{clockText(total - shown)}</p>
        <p className="mt-sub">مضى <span className="n ltr">{clockText(shown)}</span></p>
        <StillLine p={shown / total} marks={marks.map((t) => t / total)} live ripple={ripple} double={double} label={lineLabel} />
        <p className="mt-next">{nextBellText(elapsed, marks, run.bell, total)}</p>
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
  const shellSession = useStore((s) => s.session)
  const [startHard] = useState(query.demo === 'checkin-hard')
  useEffect(() => {
    const d = query.demo
    if (!d) return
    if (d === 'settle') { sess.setMeditate({ minutes: 10, bell: 'half' }); sess.startMeditate({ settleLeft: 7 }) }
    if (d === 'run') { sess.setMeditate({ minutes: 10, bell: 'half' }); sess.startMeditate({ elapsed: 138 }) }
    if (d === 'checkin' || d === 'checkin-hard') sess.demoMeditateCheckin()
    setQuery({ demo: undefined })
  }, [query.demo, setQuery])
  // the shell bar was stopped elsewhere (the toolbar): the session ends as on «إنهاء»
  useEffect(() => {
    if (run && !shellSession) sess.endMeditate(Date.now() - run.startedAt)
  }, [shellSession, run])
  return (
    <div className="ss-immersive mt-immersive">
      {run ? <Live key={run.createdAt} /> : checkin ? <Checkin startHard={startHard} /> : <NoSession />}
    </div>
  )
}
