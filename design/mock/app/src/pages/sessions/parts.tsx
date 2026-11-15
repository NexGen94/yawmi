/* Local pieces of «الجلسات», built from tokens and the shared look (requests to fold some into
   src/ui are in the report):
   - Plant: the plant of a focus session, 0 (seed) to 4 (bud), as the real app (charts/Plant.tsx).
   - HourBars: focus minutes by hour, the earliest hour at the right (RTL), one series, its table.
   - MinutesSlider: the breath length 1–10 minutes, the board's range with a handle.
   - Switch: one on/off choice (the breath tone).
   - SessionTop: the head of a screen a session owns: a round glass stop, the title, a round glass
     «إخفاء». It carries the page's one <h1 id="page-title">.
   - useNow / useReducedMotion. */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { GlassButton, Disclosure, cx } from '@/ui'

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

export function useReducedMotion() {
  const q = '(prefers-reduced-motion: reduce)'
  const [r, setR] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches)
  useEffect(() => {
    const m = window.matchMedia?.(q)
    if (!m) return
    const f = () => setR(m.matches)
    m.addEventListener?.('change', f)
    return () => m.removeEventListener?.('change', f)
  }, [])
  return r
}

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

/* ---------- the length of a breath session ---------- */
export function MinutesSlider({ value, min, max, onChange, label, disabled }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string; disabled?: boolean }) {
  const id = useId()
  const words = value === 1 ? 'دقيقة واحدة' : value === 2 ? 'دقيقتان' : value <= 10 ? `${value} دقائق` : `${value} دقيقة`
  return (
    <div className="ss-slider">
      <div className="ss-slider-h">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="n">{words}</output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        disabled={disabled}
        aria-valuetext={words}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ['--p' as string]: `${((value - min) / (max - min)) * 100}%` }}
      />
      <div className="ss-slider-ends" aria-hidden="true"><span className="n">{min}</span><span className="n">{max}</span></div>
    </div>
  )
}

/* ---------- one on/off choice ---------- */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="ss-switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span className="grow">{label}</span>
      <span className="word">{checked ? 'مفعّلة' : 'متوقفة'}</span>
      <span className="track" aria-hidden="true"><i /></span>
    </button>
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
