/* Local pieces of «الجلسات», built from tokens and the shared look (requests to fold some into
   src/ui are in the report):
   - Plant: the plant of a focus session, 0 (seed) to 4 (bud), as the real app (charts/Plant.tsx).
   - HourBars: focus minutes by hour, the earliest hour at the right (RTL), one series, its table.
   - SessionTop: the head of a screen a session owns: a round glass stop, the title, a round glass
     «إخفاء». It carries the page's one <h1 id="page-title">.
   - PacedOrb: the breathing orb of the five methods, with the hold phases (the orb rests) and the short
     second inhale of cyclic sighing (the orb grows the last step).
   - SessionBusy / BusyWhy: one session at a time (session-store `busyWith`): the same banner, link
     back and sentence on the three session pages while a session of another kind runs.
   - useNow / useReducedMotion. */
import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react'
import type { RunningSession, SessionKind } from '@/data/store'
import { Banner, BreathOrb, Button, GlassButton, Disclosure, Why, cx } from '@/ui'
import { cycleSeconds, phasesOf, SESSION_BUSY, type BreathPattern } from './mock-extra'

/** The screen each running session owns. */
export const SESSION_PAGE: Record<SessionKind, string> = { focus: 'focus/session', breath: 'breath/session', meditate: 'meditate/session' }
/** The running session of another kind: what it is, and the way back to it. */
export function SessionBusy({ session }: { session: RunningSession }) {
  return <Banner tone="info" action={<Button variant="quiet" to={SESSION_PAGE[session.kind]}>العودة إلى الجلسة</Button>}>{SESSION_BUSY}</Banner>
}
/** Under the disabled start: why it is disabled («بدء التأمل», «بدء»…). */
export function BusyWhy({ what }: { what: string }) {
  return <Why>{`«${what}» معطّل حتى تُنهى الجلسة الجارية.`}</Why>
}

export function useNow(on: boolean, ms = 250) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = window.setInterval(() => setNow(Date.now()), ms)
    return () => window.clearInterval(t)
  }, [on, ms])
  return now
}

/** the shared one (src/ui/hooks.ts), kept here as a name for this group's files */
export { useReducedMotion } from '@/ui/hooks'

/* ---------- the plant ---------- */
export function Plant({ stage, size = 96 }: { stage: number; size?: number }) {
  const on = (n: number) => (stage >= n ? 'on' : '')
  return (
    <svg className="ss-plant" viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={`نبتة التركيز: المرحلة ${stage} من 4`}>
      <circle className="seed" cx="60" cy="90" r="3.5" />
      <g className={cx('part', on(1))}><path className="stem" d="M60 92V70" /></g>
      <g className={cx('part', on(2))}>
        <ellipse className="leaf" cx="47" cy="78" rx="11" ry="5.5" transform="rotate(-25 47 78)" />
        <ellipse className="leaf" cx="73" cy="78" rx="11" ry="5.5" transform="rotate(25 73 78)" />
      </g>
      <g className={cx('part', on(3))}>
        <path className="stem" d="M60 72V48" />
        <ellipse className="leaf" cx="48" cy="58" rx="10" ry="5" transform="rotate(-30 48 58)" />
        <ellipse className="leaf" cx="72" cy="58" rx="10" ry="5" transform="rotate(30 72 58)" />
      </g>
      <g className={cx('part', on(4))}><circle className="bud" cx="60" cy="41" r="9" /><circle className="bud-core" cx="60" cy="41" r="3.5" /></g>
      <path className="pot" d="M38 92h44l-6 22H44z" />
    </svg>
  )
}

/* ---------- hours ---------- */
const h12 = (h: number) => (h % 12 === 0 ? 12 : h % 12)
/** «2:00 مساءً»: the full hour, for the tooltip, the table and the spoken sentence. */
const hourLabel = (h: number) => `${h12(h)}:00 ${h < 12 ? 'صباحاً' : 'مساءً'}`
/** «3 م»: the short tick under the axis. */
const hourTick = (h: number) => `${h12(h)} ${h < 12 ? 'ص' : 'م'}`
/** Minutes by hour, `from` the first hour. The earliest hour is at the right (time runs right to left).
 *  The highest hour carries its minutes; every bar has a tooltip; the table is folded under it. */
export function HourBars({ values, from = 8, spokenNote }: { values: number[]; from?: number; spokenNote: string }) {
  const max = Math.max(...values, 0)
  const top = values.indexOf(max)
  const spoken = max > 0
    ? `توزيع ساعات التركيز ${spokenNote}: أكثر ساعة تركيزاً ${hourLabel(from + top)} بـ${max} دقيقة`
    : `توزيع ساعات التركيز ${spokenNote}: لا دقائق بعد`
  const rows = values.map((m, i) => ({ h: from + i, m })).filter((r) => r.m > 0)
  return (
    <div className="ss-hours">
      <div className="ss-hbars" role="img" aria-label={spoken} style={{ ['--cols' as string]: values.length }}>
        {values.map((m, i) => (
          <div key={i} className={cx('ss-hb', i === top && max > 0 && 'top')} title={m > 0 ? `${hourLabel(from + i)} · ${m} دقيقة` : `${hourLabel(from + i)} · بلا تركيز`}>
            {i === top && max > 0 && <span className="v n" aria-hidden="true">{m}</span>}
            <i style={{ ['--v' as string]: max ? m / max : 0 }} />
          </div>
        ))}
      </div>
      <div className="ss-haxis" aria-hidden="true" style={{ ['--cols' as string]: values.length }}>
        {values.map((_, i) => <span key={i}>{(from + i) % 3 === 0 ? hourTick(from + i) : ''}</span>)}
      </div>
      <Disclosure summary="جدول الساعات">
        {rows.length ? (
          <ul className="ss-htable">
            {rows.map((r) => <li key={r.h}><span>{hourLabel(r.h)}</span><span>{r.m} دقيقة</span></li>)}
          </ul>
        ) : <p className="t-label">لا بيانات بعد</p>}
      </Disclosure>
    </div>
  )
}

/* ---------- the head of a screen the session owns ---------- */
export function SessionTop({ title, meta, onStop, stopLabel, end }: { title: string; meta?: ReactNode; onStop?: () => void; stopLabel?: string; end?: ReactNode }) {
  return (
    <header className="ss-top">
      {onStop ? <GlassButton icon="x" label={stopLabel ?? 'إنهاء الجلسة'} onClick={onStop} /> : <span className="ss-top-gap" />}
      <div className="grow">
        <h1 id="page-title">{title}</h1>
        {meta && <p className="meta">{meta}</p>}
      </div>
      {end ?? <span className="ss-top-gap" />}
    </header>
  )
}

/* ---------- the paced orb ---------- */
/** The keyframes of one breath of a method, from its real phases: the inner orb grows through the
 *  inhale (most of the way when a short second inhale follows, which completes it), rests through a hold at full size, shrinks through the exhale, rests through a hold at the
 *  small size. Each growing or shrinking interval eases; a rest has equal values at both ends, so it
 *  is still. Offsets that fall on one point (a phase of 0 seconds) are merged. */
export function pacedKeyframes(name: string, p: BreathPattern) {
  const len = cycleSeconds(p)
  const stops = new Map<number, number>()
  let t = 0
  stops.set(0, 0.8)
  // with a second short inhale (cyclic sighing) the first one stops short of full size and the second tops it up
  const topUp = phasesOf(p).some((ph) => ph.kind === 'inhale2')
  for (const ph of phasesOf(p)) {
    t += ph.secs
    const scale = ph.kind === 'inhale' ? (topUp ? 0.93 : 1) : ph.kind === 'inhale2' || ph.kind === 'holdIn' ? 1 : 0.8
    stops.set(Math.round((t / len) * 100 * 1e4) / 1e4, scale)
  }
  const frames = [...stops.entries()].sort((a, b) => a[0] - b[0]).map(([at, scale]) => `${at}%{transform:scale(${scale})}`)
  return `@keyframes ${name}{${frames.join('')}}`
}

/** The orb of a method. It is the shared `BreathOrb` (the board's look) driven by this method's real
 *  phases. `live` animates it (never under reduced motion: the caller passes `live={!reduced}`); `delay`
 *  is how many seconds into the cycle it starts, so it agrees with the words of a running session;
 *  `holding` pauses the turn of the ring too, so a hold is a complete rest. */
export function PacedOrb({ pattern, live, big, label, delay = 0, holding }: { pattern: BreathPattern; live: boolean; big?: boolean; label: string; delay?: number; holding?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const name = `ss-breath-${id}`
  const style = { ['--ss-cycle' as string]: `${cycleSeconds(pattern)}s`, ['--ss-delay' as string]: `${-delay}s`, ['--ss-anim' as string]: name } as CSSProperties
  return (
    <div className={cx('ss-paced', live && 'on')} data-hold={holding ? 'true' : undefined} style={style}>
      <style>{pacedKeyframes(name, pattern)}</style>
      <BreathOrb big={big} label={label} />
    </div>
  )
}
