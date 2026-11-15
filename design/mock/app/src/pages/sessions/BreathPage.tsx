/* التنفّس · الخمول (web/src/pages/breath/index.tsx), on the board's breath artboard: the orb first (it
   previews the chosen method at its real phases, holds included, and is still under reduced motion), the
   method's name, its pace and its fixed length (whole cycles), the two-line explanation, the ONE «بدء»,
   and the safety sentence in full right under it (the hold sentence for the two methods with a hold, R3).
   Then the sound switch, and the four methods as cards (name, when it is used, pace, length, how strong
   the evidence is, the hold caution). Pace, length and ratio are not choices: nothing on this page changes
   them (N5). The week and the two tests sit in the side column (390: under the session).
   Entry: ?method=<id> chooses a method once (the index and the screenshots use it). */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { BREATH_EVIDENCE_NOTE, BREATH_HOLD_CAUTION, BREATH_SAFETY, BREATH_SAFETY_HOLD, BREATH_WEEK, WEEK_DAYS } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import { Button, Card, CardHeader, Disclosure, GroupHeader, Icon, PillBars, Ring, Skeleton, StateFrame, Switch, countWord, cx, minutesWord } from '@/ui'
import {
  BREATH_PATTERNS, BREATH_SOUND_LABEL, BREATH_SUGGESTED, BREATH_TESTS_REAL, BREATH_WEEK_TARGET, plannedSeconds, type BreathPattern,
} from './mock-extra'
import { PacedOrb, useNow, useReducedMotion } from './parts'
import { clockText, sess, useSess } from './session-store'
import './sessions.css'

const secWord = (n: number) => countWord(n, 'ثانية')
export const patternOf = (id: string) => BREATH_PATTERNS.find((p) => p.id === id) ?? BREATH_PATTERNS[0]
/** «30 دورة · 5:00 د»: the fixed length of a method, as whole cycles and the time they take. */
export const lengthText = (p: BreathPattern) => `${countWord(p.cycles, 'دورة')} · ${clockText(plannedSeconds(p))} د`
/** The same, said in words. */
export function spokenLength(p: BreathPattern) {
  const t = plannedSeconds(p)
  const m = Math.floor(t / 60)
  const r = t % 60
  return `${countWord(p.cycles, 'دورة')}، ${r ? `${minutesWord(m)} و${secWord(r)}` : minutesWord(m)}`
}
const OFFLINE_CHOICE = 'الجلسة تعمل بلا اتصال وتُحفظ على هذا الجهاز. حفظ الاختيارات للمرة القادمة ينتظر الاتصال.'

/* ---------- the week ---------- */
export function useBreathWeek() {
  const { pageState } = useMock()
  const extra = useSess((s) => s.breathExtra)
  const empty = pageState === 'empty'
  const days = BREATH_WEEK.map((m, i) => (empty ? 0 : m) + (i === BREATH_WEEK.length - 1 ? extra : 0))
  const total = Math.floor(days.reduce((a, b) => a + b, 0) + 1e-9)
  const count = empty ? (extra ? 1 : 0) : days.filter((d) => d > 0).length
  return { days, total, count, empty: empty && !extra }
}

function WeekCard({ onStart }: { onStart: () => void }) {
  const w = useBreathWeek()
  const { pageState } = useMock()
  const labels = WEEK_DAYS.map((d) => d.short)
  return (
    <Card hue="bre" aria-labelledby="bw-h">
      <CardHeader icon="wind" hue="bre" title="آخر 7 أيام" sub="الأساليب الأربعة وحدها، والاختباران لا يُحسبان" level={2} id="bw-h" />
      <StateFrame
        skeleton={<div className="ss-week"><Skeleton round w={112} h={112} /><Skeleton h={90} /></div>}
        empty={{ icon: 'wind', hue: 'bre', title: 'لا جلسات بعد', text: 'دقائق التنفّس تظهر هنا يوماً بيوم، وحلقتها مقابل هدف الأسبوع.', action: <Button variant="tonal" icon="play" onClick={onStart}>بدء جلسة</Button> }}
        state={pageState === 'empty' && !w.empty ? 'normal' : undefined}
        errorText="تعذّر تحديث الأسبوع الآن. هذه آخر نسخة محفوظة."
        offlineText="الجلسات الجديدة تُحسب هنا عند عودة الاتصال."
      >
        <div className="ss-week">
          <div role="img" aria-label={`دقائق التنفّس في آخر 7 أيام: ${w.total} من ${BREATH_WEEK_TARGET} دقيقة`}>
            <Ring value={(w.total / BREATH_WEEK_TARGET) * 100} hue="bre" size={112}>
              <span className="n">{w.total}</span>
              <small>{`من ${BREATH_WEEK_TARGET} د`}</small>
            </Ring>
          </div>
          <div className="ss-week-t">
            <b>{w.count ? `${countWord(w.count, 'يوم')} فيها جلسة` : 'بلا جلسات'}</b>
            <span>{`هدف الأسبوع ${BREATH_WEEK_TARGET} دقيقة`}</span>
          </div>
        </div>
        <PillBars values={w.days.map((d) => (d > 0 ? d : null))} labels={labels} hue="bre" max={10} unit={11} spoken={`دقائق كل يوم، من الأقدم إلى اليوم: ${w.days.map((d, i) => `${labels[i]} ${d}`).join('، ')}`} />
      </StateFrame>
    </Card>
  )
}

/* ---------- the two tests: two taps each, capped ---------- */
function TimedTest({ kind, busy, onActive }: { kind: 'exhale' | 'hold'; busy: boolean; onActive: (on: boolean) => void }) {
  const t = BREATH_TESTS_REAL[kind]
  const { pageState } = useMock()
  const [started, setStarted] = useState<number | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [history, setHistory] = useState<number[]>([])
  const now = useNow(started !== null, 200)
  const done = useRef(false)
  const meanOf = () => {
    const all = [...(pageState === 'empty' ? [] : [t.mean]), ...history]
    return all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : null
  }
  const stop = (end: number) => {
    if (started === null || done.current) return
    done.current = true
    const spent = Math.min(t.cap, Math.max(0, Math.round((end - started) / 1000)))
    const mean = meanOf()
    setStarted(null)
    onActive(false)
    if (spent < 1) return setResult('المدة أقصر من ثانية، ولم يُسجَّل قياس')
    setHistory((h) => [...h, spent])
    setResult([secWord(spent), mean === null ? 'لا متوسط شخصي بعد' : `المتوسط الشخصي ${secWord(mean)}`, kind === 'hold' ? 'رقم شخصي' : ''].filter(Boolean).join(' · '))
  }
  useEffect(() => {
    if (started !== null && now - started >= t.cap * 1000) stop(started + t.cap * 1000)
  })
  const secs = started === null ? 0 : Math.min(t.cap, Math.max(0, Math.floor((now - started) / 1000)))
  return (
    <div className="ss-test">
      {kind === 'hold' && <p className="ss-note strong">{BREATH_TESTS_REAL.hold.note}</p>}
      <p className="ss-note">
        {kind === 'exhale'
          ? `تُقاس مدة زفير واحد بطيء بنقرتين: الأولى عند بدئه، والثانية عند انتهائه. يتوقف القياس وحده عند ${t.cap} ثانية.`
          : `يتوقف القياس وحده عند ${t.cap} ثانية.`}
      </p>
      {started !== null ? (
        <div className="ss-test-run">
          <span className="ss-test-clock n" role="timer" aria-label={secWord(secs)}>{secs}<small>{secs >= 3 && secs <= 10 ? 'ثوانٍ' : 'ثانية'}</small></span>
          <Button variant="tonal" icon="stop" onClick={() => stop(Date.now())}>{t.stop}</Button>
        </div>
      ) : (
        <Button variant="tonal" icon="play" disabled={busy} onClick={() => { done.current = false; setResult(null); setStarted(Date.now()); onActive(true) }}>{t.start}</Button>
      )}
      {result && started === null && <output className="ss-test-out">{result}</output>}
      {!result && started === null && (
        <p className="ss-note">{meanOf() === null ? 'لا متوسط شخصي بعد' : `المتوسط الشخصي حتى الآن ${secWord(meanOf() ?? 0)}`}</p>
      )}
    </div>
  )
}

function Tests() {
  const [active, setActive] = useState<'exhale' | 'hold' | null>(null)
  const { pageState } = useMock()
  return (
    <>
      <Card hue="bre" aria-labelledby="ex-h">
        <CardHeader icon="wind" hue="bre" title={BREATH_TESTS_REAL.exhale.title} level={2} id="ex-h" />
        <StateFrame skeleton={<Skeleton h={90} shape="item" />} state={pageState === 'error' ? 'normal' : undefined}>
          <TimedTest kind="exhale" busy={active === 'hold'} onActive={(on) => setActive(on ? 'exhale' : null)} />
        </StateFrame>
      </Card>
      <Disclosure summary={BREATH_TESTS_REAL.hold.title} note="اختياري">
        <TimedTest kind="hold" busy={active === 'exhale'} onActive={(on) => setActive(on ? 'hold' : null)} />
      </Disclosure>
    </>
  )
}

/* ---------- the session (idle) ---------- */
function SessionHero({ wide, startRef }: { wide: boolean; startRef: RefObject<HTMLDivElement | null> }) {
  const choice = useSess((s) => s.choice)
  const { pageState } = useMock()
  const reduced = useReducedMotion()
  const p = patternOf(choice.pattern)
  const start = () => {
    sess.startBreath()
    navigate('breath/session')
  }
  return (
    <section className={cx('ss-bhero', wide && 'wide')} aria-labelledby="bh-name">
      <div className="ss-orbwrap">
        <PacedOrb key={p.id} pattern={p} live={!reduced} label={`معاينة إيقاع ${p.title}: ${p.note}`} />
      </div>
      <div className="ss-bcontrols">
        <div className="ss-bname">
          <h2 id="bh-name">{p.title}</h2>
          <p>{p.note}</p>
          <p className="ss-len"><span aria-hidden="true">{lengthText(p)}</span><span className="sr">{spokenLength(p)}</span></p>
        </div>
        <div className="ss-about">
          {p.about.map((line) => <p key={line}>{line}</p>)}
        </div>
        <div ref={startRef} className="ss-start">
          <Button variant="primary" icon="play" wide aria-label={`بدء ${p.title}`} onClick={start}>بدء</Button>
          <p className="safety">{p.holds ? BREATH_SAFETY_HOLD : BREATH_SAFETY}</p>
          {pageState === 'offline' && <p className="ss-note">{OFFLINE_CHOICE}</p>}
        </div>
        <Switch label={BREATH_SOUND_LABEL} stateWord hue="bre" checked={choice.sound} onChange={(sound) => sess.setChoice({ sound })} />
      </div>
    </section>
  )
}

/* One method as a radio card: the shared look of a method row (`.prow`: icon, name, the mark) with the
   method's lines. Its name is the title; the lines are its description. */
function MethodCard({ p, selected, suggested }: { p: BreathPattern; selected: boolean; suggested: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      data-pattern={p.id}
      className={cx('prow', 'ss-mcard', selected && 'on')}
      aria-labelledby={`mc-${p.id}-t`}
      aria-describedby={`mc-${p.id}-d`}
      onClick={() => sess.pickPattern(p.id)}
    >
      <Icon name={p.icon} size="l" />
      <span>
        <b id={`mc-${p.id}-t`}>{p.title}{suggested && <span className="ss-sug">مقترح لهذه الساعة</span>}</b>
        <span id={`mc-${p.id}-d`} className="ss-mlines">
          <small><span className="ss-lbl">متى يُستعمل: </span>{p.when}</small>
          <small>{p.note}</small>
          <small className="ss-len"><span aria-hidden="true">{lengthText(p)}</span><span className="sr">{spokenLength(p)}</span></small>
          <small className="ss-evid"><b>قوة الدليل: {p.evidence.level}</b> · {p.evidence.text}</small>
          {p.holds && <small className="ss-caution"><Icon name="info" size="xs" />{BREATH_HOLD_CAUTION}</small>}
        </span>
      </span>
      <Icon name={selected ? 'check' : 'chev'} className="chev" />
    </button>
  )
}

function Patterns({ cols }: { cols: boolean }) {
  const choice = useSess((s) => s.choice)
  const { time } = useMock()
  const suggested = BREATH_SUGGESTED[time]
  const move = (dir: number) => {
    const i = BREATH_PATTERNS.findIndex((p) => p.id === choice.pattern)
    const next = BREATH_PATTERNS[(i + dir + BREATH_PATTERNS.length) % BREATH_PATTERNS.length]
    sess.pickPattern(next.id)
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-pattern="${next.id}"]`)?.focus())
  }
  return (
    <section aria-labelledby="pat-h" className="ss-patterns">
      <GroupHeader title="الأسلوب" id="pat-h"><span className="grow" /><span>أربعة أساليب بوتيرة ومدة ثابتتين</span></GroupHeader>
      <div
        className={cx('ss-prows', cols && 'cols')}
        role="radiogroup"
        aria-labelledby="pat-h"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); move(1) }
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); move(-1) }
        }}
      >
        {BREATH_PATTERNS.map((p) => <MethodCard key={p.id} p={p} selected={p.id === choice.pattern} suggested={p.id === suggested} />)}
      </div>
      <p className="ss-note">{BREATH_EVIDENCE_NOTE}</p>
    </section>
  )
}

export default function BreathPage({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const running = useSess((s) => s.breath)
  const checkin = useSess((s) => s.checkin)
  const { time } = useMock()
  const w = useBreathWeek()
  const startRef = useRef<HTMLDivElement>(null)
  const focusStart = () => startRef.current?.querySelector<HTMLElement>('.btn.primary')?.focus()

  useEffect(() => { sess.followTime() }, [time])
  useEffect(() => { if (running || checkin) navigate('breath/session') }, [running, checkin])
  // ?method=<id> chooses a method once and leaves the address clean
  useEffect(() => {
    if (!query.method) return
    sess.pickPattern(query.method)
    setQuery({ method: undefined })
  }, [query.method, setQuery])

  const header = <PageHeader title="التنفّس" meta={`آخر 7 أيام: ${w.total} من ${BREATH_WEEK_TARGET} دقيقة`} />
  if (layout === 'phone') {
    return (
      <>
        {header}
        <div className="ss-col">
          <SessionHero wide={false} startRef={startRef} />
          <Patterns cols={false} />
          <WeekCard onStart={focusStart} />
          <Tests />
        </div>
      </>
    )
  }
  return (
    <>
      {header}
      <div className={layout === 'desk' ? 'ss-grid' : 'ss-col'}>
        <div className="ss-col">
          <Card className="ss-bcard"><SessionHero wide startRef={startRef} /></Card>
          <Patterns cols />
        </div>
        <div className={layout === 'desk' ? 'ss-col' : 'ss-two'}>
          <WeekCard onStart={focusStart} />
          <div className="ss-col"><Tests /></div>
        </div>
      </div>
    </>
  )
}
