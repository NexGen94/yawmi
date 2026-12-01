/* The figures of «بلّور الليل». Time runs right to left in every one: the oldest at the right
   (the start side), today at the left. Colour carries identity only with a word or a shape beside
   it; text wears ink tokens, never the series colour (dataviz non-negotiables). */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Hue, IconName } from '@/data/mock'
import { DAY_NAMES } from '@/data/mock'
import { hrefOf } from '@/router/router'
import { Icon } from './Icon'
import { cx, hueClass } from './primitives'
import { hijriSuffix } from '@/lib/hijri'
import { MONTHS, WEEKDAYS } from './words'

const HUE_VAR: Record<Hue, string> = { hab: 'var(--hab)', foc: 'var(--foc)', moo: 'var(--moo)', bre: 'var(--bre)', late: 'var(--late)', ink: 'var(--ink-3)' }

/* ---------- Ring: fills from the top towards the left ---------- */
export interface RingProps {
  /** 0–100; null draws the track only («لم يُسجَّل») */
  value: number | null
  hue: Hue
  /** 92 (trio), 112 (trio on desktop), 200 (big) */
  size?: number
  stroke?: number
  children?: ReactNode
}
export function Ring({ value, hue, size = 92, stroke, children }: RingProps) {
  const r = size >= 160 ? 44 : 42
  const sw = stroke ?? (size >= 160 ? 7 : 10)
  const v = value == null ? 0 : Math.max(0, Math.min(100, value))
  return (
    <div className={size >= 160 ? 'bigring' : 'ringbox'} style={{ width: size, height: size }}>
      <svg className="ringsvg" viewBox="0 0 100 100" aria-hidden="true" style={{ width: size, height: size }}>
        <circle className="trk" cx="50" cy="50" r={r} style={{ strokeWidth: sw }} />
        {value != null && v > 0 && (
          <circle className="val" cx="50" cy="50" r={r} pathLength={100} style={{ ['--c' as string]: HUE_VAR[hue], strokeDasharray: `${v} 100`, strokeWidth: sw }} />
        )}
      </svg>
      <div className="mid">{children}</div>
    </div>
  )
}

export interface TrioItem {
  key: string
  label: string
  hue: Hue
  value: number | null
  /** the big centre: «7/16», «50», «4/5», «–» */
  figure: string
  /** under the figure: «عادة»، «من 120 د»، «صباحاً» */
  unit: string
  /** the spoken sentence: «العادات: 7 من 16 منجزة» */
  spoken: string
  /** makes the cell a link */
  to?: string
}
/** Three rings in one card: habits, focus, mood (the first thing on the home page). Each cell is a list
 *  item; a cell with `to` holds a real link (its role is kept: 06-review ع1، B6). `dense` is the phone
 *  home's tighter card (86px rings), so six habit rows fit the first screen (ع-3). */
export function RingTrio({ items, big, dense }: { items: TrioItem[]; big?: boolean; dense?: boolean }) {
  return (
    <div className={cx('trio', big && 'big', dense && 'dense')} role="list">
      {items.map((it) => {
        const body = (
          <>
            <Ring value={it.value} hue={it.hue} size={big ? 112 : dense ? 86 : 92}>
              <span className="n">{it.figure}</span>
              <small>{it.unit}</small>
            </Ring>
            <span className="lbl">{it.label}</span>
            <span className="sr">{it.spoken}</span>
          </>
        )
        return it.to ? (
          <div key={it.key} role="listitem">
            <a href={hrefOf(it.to)} className="trio-cell" aria-label={it.spoken}>{body}</a>
          </div>
        ) : (
          <div key={it.key} role="listitem">{body}</div>
        )
      })}
    </div>
  )
}

/** The big ring with a figure and a caption in the centre, and an optional pair under it. */
export function BigRing({ value, hue, figure, caption, spoken, children }: { value: number | null; hue: Hue; figure: ReactNode; caption: ReactNode; spoken: string; children?: ReactNode }) {
  return (
    <div>
      <div role="img" aria-label={spoken}>
        <Ring value={value} hue={hue} size={200}>
          <span className="n">{figure}</span>
          <span className="cap">{caption}</span>
        </Ring>
      </div>
      {children && <div className="duo">{children}</div>}
    </div>
  )
}
/** One of the pair under the big ring: a round tile, a number with its unit, a label. */
export function DuoItem({ icon, hue, value, unit, label }: { icon: IconName; hue: Hue; value: ReactNode; unit?: string; label: string }) {
  return (
    <div>
      <span className={cx('tile round', hueClass(hue))}><Icon name={icon} /></span>
      <span className="n">{value}{unit && <small>{unit}</small>}</span>
      <span className="lab">{label}</span>
    </div>
  )
}

/* ---------- Dial: 48 ticks, 0 at the right, 100 at the left ---------- */
export function Dial({ value, max = 100, big, label, unit = 'من 100' }: { value: number; max?: number; big?: boolean; label: string; unit?: string }) {
  const v = (value / max) * 100
  const N = 48
  const ticks: ReactNode[] = []
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1)
    const th = ((135 - 270 * t) * Math.PI) / 180
    const x1 = 100 + Math.sin(th) * 80, y1 = 100 - Math.cos(th) * 80, x2 = 100 + Math.sin(th) * 95, y2 = 100 - Math.cos(th) * 95
    const col = t * 100 <= v
      ? t < 0.5
        ? `color-mix(in oklab, var(--late) ${Math.round((1 - 2 * t) * 100)}%, var(--moo))`
        : `color-mix(in oklab, var(--moo) ${Math.round((2 - 2 * t) * 100)}%, var(--hab))`
      : 'var(--surface-3)'
    ticks.push(<line key={i} x1={x1.toFixed(1)} y1={y1.toFixed(1)} x2={x2.toFixed(1)} y2={y2.toFixed(1)} style={{ stroke: col }} strokeWidth="3.4" strokeLinecap="round" />)
  }
  const tv = ((135 - (270 * v) / 100) * Math.PI) / 180
  return (
    <div className={cx('dial', big && 'big')} role="img" aria-label={label}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        {ticks}
        <circle cx="100" cy="100" r="66" style={{ fill: 'var(--surface-2)', stroke: 'var(--hair)' }} strokeWidth="1" />
        <circle cx={(100 + Math.sin(tv) * 71).toFixed(1)} cy={(100 - Math.cos(tv) * 71).toFixed(1)} r="4.5" style={{ fill: 'var(--ink)' }} />
      </svg>
      <div className="mid" aria-hidden="true"><span className="n">{value}</span><small>{unit}</small></div>
      <span className="end lo n" aria-hidden="true">0</span>
      <span className="end hi n" aria-hidden="true">{max}</span>
    </div>
  )
}
/** Three small figures beside or under a dial: «الأعلى هذا الأسبوع 88 · الأدنى 41 · المتوسط 69». */
export function Trip({ items, column }: { items: { label: string; value: ReactNode }[]; column?: boolean }) {
  return (
    <div className={cx('trip', column && 'col')}>
      {items.map((it) => (
        <div key={it.label}><small>{it.label}</small><span className="n">{it.value}</span></div>
      ))}
    </div>
  )
}

/* ---------- Segmented bar: fills from the right ---------- */
export function SegBar({ value, hue = 'hab', icon = 'chart', caption, spoken, inset }: { value: number; hue?: Hue; icon?: IconName; caption?: string; spoken: string; inset?: boolean }) {
  return (
    <div className={cx('segbar', inset && 'inset', hueClass(hue))} role="img" aria-label={spoken}>
      <Icon name={icon} />
      {caption && <span className="cap" aria-hidden="true">{caption}</span>}
      <div className="segs" style={{ ['--p' as string]: `${Math.min(100, value)}%` }} aria-hidden="true" />
      <span className="n" aria-hidden="true">{Math.round(value)}%</span>
    </div>
  )
}

/* ---------- Level bars ---------- */
export function LevelBars({ rows }: { rows: { label: string; pct: number; dur: string; hue: Hue }[] }) {
  return (
    <div className="lvls">
      {rows.map((r) => (
        <div className="lvl" key={r.label}>
          <span>{r.label}</span>
          <span className="bar" aria-hidden="true"><i style={{ ['--p' as string]: `${r.pct}%`, ['--c' as string]: HUE_VAR[r.hue] }} /></span>
          <span className="n">{r.pct}%</span>
          <span className="dur">{r.dur}</span>
        </div>
      ))}
    </div>
  )
}

/* ---------- Sparkline and trend card ---------- */
export function Sparkline({ values, width = 112, height = 54 }: { values: number[]; width?: number; height?: number }) {
  const W = width, H = height, p = 5
  if (values.length < 2) {
    return <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"><line x1="0" y1={H - p} x2={W} y2={H - p} style={{ stroke: 'var(--line)' }} strokeWidth="1.5" strokeDasharray="3 5" /></svg>
  }
  const mn = Math.min(...values), mx = Math.max(...values), n = values.length
  const X = (i: number) => W - p - (i * (W - 2 * p)) / (n - 1)
  const Y = (x: number) => H - p - ((x - mn) / (mx - mn || 1)) * (H - 2 * p - 6)
  const d = values.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(x).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${d} L${X(n - 1).toFixed(1)} ${H} L${X(0).toFixed(1)} ${H}Z`} style={{ fill: 'var(--h, var(--foc))' }} fillOpacity=".16" />
      <path d={d} style={{ fill: 'none', stroke: 'var(--h, var(--foc))' }} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={X(n - 1).toFixed(1)} cy={Y(values[n - 1]).toFixed(1)} r="3.6" style={{ fill: 'var(--h, var(--foc))', stroke: 'var(--surface)' }} strokeWidth="2" />
    </svg>
  )
}

export interface TrendCardProps {
  code?: string
  title: string
  value: string
  valueNote?: string
  status: string
  hue: Hue
  spark: number[]
  to?: string
  compact?: boolean
}
/** An outcome (or any measure) at a glance: code + name, one big figure, its status in a word, and
 *  a small line from the oldest (right) to today (left). */
export function TrendCard({ title, value, valueNote, status, hue, spark, to, compact }: TrendCardProps) {
  const body = (
    <>
      <div className="th">
        <span className="tt">{title}</span>
        <span className="grow" />
        {to && <Icon name="chev" className="chev" />}
      </div>
      <div className="val"><span className="n">{value}</span>{valueNote && <small>{valueNote}</small>}</div>
      <div className={cx('st', hueClass(hue))}><span className="dot" aria-hidden="true" />{status}</div>
      <div className={cx('spark', hueClass(hue))}><Sparkline values={spark} width={compact ? 92 : 112} /></div>
    </>
  )
  const cls = cx('card trend', compact && 'compact')
  return to ? <a href={hrefOf(to)} className={cls}>{body}</a> : <div className={cls}>{body}</div>
}

/* ---------- Week strip: the last 7 days, today at the left ---------- */
export function WeekStrip({ days, hue = 'hab', selected, onSelect }: {
  /** `word` replaces the spoken «n% منجز» where a percent means nothing (an abstain day: «نظيف») */
  days: { iso: string; short: string; day: number; pct: number; future?: boolean; today?: boolean; word?: string }[]
  hue?: Hue
  selected?: string
  onSelect?: (iso: string) => void
}) {
  return (
    <div className={cx('wstrip', hueClass(hue))} role={onSelect ? 'group' : 'list'} aria-label="الأيام السبعة الأخيرة">
      {days.map((d) => {
        const cls = cx('wd', d.today && 'today', d.future && 'future')
        const inner = (
          <>
            <span>{d.short}</span>
            <span className="num n" style={{ ['--p' as string]: d.today ? 0 : d.pct }}>{d.day}</span>
            <span className="sr">{d.word ?? `${Number.isFinite(d.pct) ? d.pct : 0}% منجز`}</span>
          </>
        )
        return onSelect ? (
          <button key={d.iso} type="button" className={cls} aria-pressed={selected === d.iso} onClick={() => onSelect(d.iso)}>{inner}</button>
        ) : (
          <div key={d.iso} className={cls} role="listitem">{inner}</div>
        )
      })}
    </div>
  )
}

/* ---------- Week grid: habits × 7 days ---------- */
const SQ: Record<string, string> = { '1': 'd', '0': '', '-': 'x', p: 'p', t: 't', s: 'x' }
const SQ_WORD: Record<string, string> = { '1': 'منجزة', '0': 'لم تُنجز', '-': 'غير مجدولة', p: 'بانتظار الإرسال', t: 'مستحقة اليوم', s: 'متخطّاة' }
export function WeekGrid({ days, rows, today }: {
  /** 7 day numbers, oldest first */
  days: number[]
  rows: { code: string; name: string; icon: IconName; hue: Hue; week: string }[]
  /** the index of today in `days` (default: the last); null for a week that is over (no column marked) */
  today?: number | null
}) {
  const t = today === undefined ? days.length - 1 : today
  return (
    <div className="wg" role="table" aria-label="شبكة الأسبوع">
      <span role="row" style={{ display: 'contents' }}>
        {/* the corner cell stays in the grid flow; only its word is visually hidden (a .sr cell is
            absolutely positioned, would leave the grid and shift every column) */}
        <span role="columnheader" className="wg-corner"><span className="sr">العادة</span></span>
        {days.map((d, i) => <span role="columnheader" key={d} className={cx('hd n', i === t && 'today')} aria-current={i === t ? 'date' : undefined}>{d}</span>)}
      </span>
      {rows.map((r) => (
        <span role="row" key={r.code} style={{ display: 'contents' }}>
          <span role="rowheader" className={cx('nm', hueClass(r.hue))}><Icon name={r.icon} /><span>{r.name}</span></span>
          {r.week.split('').map((c, i) => (
            <span role="cell" key={i} className={cx('sq', SQ[c], hueClass(r.hue))} aria-label={`${days[i]}: ${SQ_WORD[c]}`} />
          ))}
        </span>
      ))}
    </div>
  )
}
export function WeekGridLegend() {
  return (
    <div className="legend t-hab">
      <span><i style={{ background: 'var(--hab)', borderRadius: 3 }} />منجزة</span>
      <span><i style={{ boxShadow: 'inset 0 0 0 1.5px var(--hab)', borderRadius: 3 }} />مستحقة اليوم</span>
      <span><i style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)', borderRadius: 3 }} />غير مجدولة</span>
      <span><i style={{ background: 'var(--surface-3)', borderRadius: 3 }} />لم تُنجز</span>
    </div>
  )
}

/* ---------- Month calendar: Sunday first, at the right ---------- */
/** The words of the calendar's marks, for the cells' spoken labels and the legend. */
export interface CalendarWords {
  /** mark 2 (a filled dot): «كل العادات» · a single habit: «منجزة» */
  full: string
  /** mark 1 (a ring): «بعضها» · a single habit: «جزء من الهدف» */
  part: string
  /** mark 0, a past day with nothing: «لا شيء» · a single habit: «لم تُنجز» */
  none: string
  /** mark -1, a day outside the cycle or not scheduled: «خارج الدورة» · «غير مجدولة» */
  off: string
  /** today with nothing yet */
  pending: string
  /** a day still to come */
  future: string
}
export const CALENDAR_WORDS: CalendarWords = { full: 'كل العادات', part: 'بعضها', none: 'لا شيء', off: 'خارج الدورة', pending: 'لم يكتمل بعد', future: 'لم يأتِ' }

export function MonthCalendar({ year = 2026, month = 11, marks, today = 15, hue = 'hab', onSelect, selected, words }: {
  year?: number; month?: number
  /** per day from the 1st: 2 all, 1 some, 0 none, -1 outside the cycle / not scheduled */
  marks: number[]
  today?: number
  hue?: Hue
  onSelect?: (day: number) => void
  selected?: number
  /** replace some of the words (a single habit: { full: 'منجزة', part: 'جزء من الهدف', none: 'لم تُنجز', off: 'غير مجدولة' }) */
  words?: Partial<CalendarWords>
}) {
  const W = { ...CALENDAR_WORDS, ...words }
  const first = new Date(year, month - 1, 1).getDay()
  const len = new Date(year, month, 0).getDate()
  // a grid of weeks (rows) and weekdays (column headers). A choosable calendar is ONE Tab stop: the
  // chosen day (or today) takes it, the arrows move (left is the next day in RTL), Home/End the week
  // ends; each day says its weekday and month (06-review C4)
  const focusDay = selected ?? Math.min(today, len)
  const cell = (d: number) => {
    const m = marks[d - 1]
    const mark = m === 2 ? 'full' : m === 1 ? 'part' : ''
    const off = m === -1
    const cls = cx('c', d === today && 'today', d > today && 'future', off && d <= today && 'out')
    const word = m === 2 ? W.full : m === 1 ? W.part : off ? W.off : d > today ? W.future : d === today ? W.pending : W.none
    const name = `${WEEKDAYS[new Date(year, month - 1, d).getDay()]} ${d} ${MONTHS[month - 1]}${hijriSuffix(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`)}: ${word}`
    const inner = <><span className="n" aria-hidden="true">{d}</span><i className={mark} aria-hidden="true" /></>
    return onSelect && d <= today
      ? <button type="button" className={cls} data-day={d} tabIndex={d === focusDay ? 0 : -1} aria-pressed={selected === d} aria-label={name} onClick={() => onSelect(d)}>{inner}</button>
      : <div className={cls} aria-label={name} role={onSelect ? undefined : 'img'}>{inner}</div>
  }
  const weeks: (number | null)[][] = []
  let row: (number | null)[] = Array.from({ length: first }, () => null)
  for (let d = 1; d <= len; d++) {
    row.push(d)
    if (row.length === 7) { weeks.push(row); row = [] }
  }
  if (row.length) weeks.push([...row, ...Array.from({ length: 7 - row.length }, () => null)])
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement
    const d = Number(t.dataset.day)
    if (!d) return
    const step: Record<string, number> = { ArrowLeft: 1, ArrowRight: -1, ArrowDown: 7, ArrowUp: -7 }
    let next = step[e.key] ? d + step[e.key] : 0
    if (e.key === 'Home') next = d - new Date(year, month - 1, d).getDay()
    if (e.key === 'End') next = d + (6 - new Date(year, month - 1, d).getDay())
    if (!next) return
    next = Math.max(1, Math.min(Math.min(today, len), next))
    const el = e.currentTarget.querySelector<HTMLElement>(`[data-day="${next}"]`)
    if (!el) return
    e.preventDefault()
    e.currentTarget.querySelectorAll<HTMLElement>('[data-day]').forEach((b) => (b.tabIndex = -1))
    el.tabIndex = 0
    el.focus()
  }
  return (
    <div className={cx('cal', hueClass(hue))} role={onSelect ? 'grid' : 'table'} aria-label={`${MONTHS[month - 1]} ${year}`} onKeyDown={onSelect ? onKey : undefined}>
      <div role="row" style={{ display: 'contents' }}>
        {DAY_NAMES.map((n, i) => <span key={n} className="dn" role="columnheader" aria-label={WEEKDAYS[i]}>{n}</span>)}
      </div>
      {weeks.map((w, wi) => (
        <div key={wi} role="row" style={{ display: 'contents' }}>
          {w.map((d, i) => <span key={d ?? `b${wi}-${i}`} role={onSelect ? 'gridcell' : 'cell'} style={{ display: 'contents' }}>{d ? cell(d) : <span />}</span>)}
        </div>
      ))}
    </div>
  )
}
/** The legend under a calendar: the filled dot, the ring, and what no mark means. Pass the same
 *  words as the calendar (`full`, `part`, `none`; `off` is added to the «بلا علامة» line when given). */
export function CalendarLegend({ words, hue = 'hab' }: { words?: Partial<CalendarWords>; hue?: Hue }) {
  const W = { ...CALENDAR_WORDS, ...words }
  const blank = words?.off ? `${W.none}، أو ${W.off}` : W.none
  return (
    <div className={cx('legend', hueClass(hue))}>
      <span><i style={{ background: 'var(--h, var(--hab))' }} />{W.full}</span>
      <span><i style={{ boxShadow: 'inset 0 0 0 1.5px var(--h, var(--hab))' }} />{W.part}</span>
      <span>بلا علامة: {blank}</span>
    </div>
  )
}

/* ---------- Pill bars ---------- */
/** Pill bars, oldest at the right. `today` (default true) rings the last bar as today's (false for a
 *  set of weekdays, whose last bar is Saturday); `target` draws the dashed target line at `at` (in the
 *  values' scale) with its words (the habit detail's «الهدف 10»). */
export function PillBars({ values, labels, hue = 'moo', max = 5, unit = 26, spoken, today = true, target }: {
  values: (number | null)[]; labels: string[]; hue?: Hue; max?: number; unit?: number; spoken: string
  today?: boolean; target?: { at: number; label: string }
}) {
  const scale = (unit * 5) / max
  const style: Record<string, string | number> = { ['--cols']: values.length, ['--unit']: `${scale}px` }
  if (target) style['--tl'] = `${Math.max(0, target.at) * scale}px`
  return (
    <div className={cx('pbars', hueClass(hue), target && 'tl')} role="img" aria-label={spoken} style={style}>
      {values.map((v, i) => (
        <div key={i} className={cx('pbar', today && i === values.length - 1 && 'today', v == null && 'empty')} style={{ ['--v' as string]: v ?? 0 }}>
          <i className="b" />
          <span aria-hidden="true">{labels[i]}</span>
        </div>
      ))}
      {target && <span className="pbars-tl" aria-hidden="true"><span>{target.label}</span></span>}
    </div>
  )
}

/* ---------- Heatmap: weeks as columns, the newest at the left ---------- */
export function Heatmap({ weeks, spoken }: { weeks: number[][]; spoken: string }) {
  return (
    <div>
      <div className="heatwrap">
        <div className="heat-rows" aria-hidden="true"><span>أحد</span><span /><span>ثلاثاء</span><span /><span>خميس</span><span /><span>سبت</span></div>
        <div className="heat" role="img" aria-label={spoken}>
          {weeks.flatMap((col, w) => col.map((lv, d) => <i key={`${w}-${d}`} className={lv < 0 ? 'f' : cx(`l${lv}`, w === weeks.length - 1 && d === 0 && 'now')} />))}
        </div>
      </div>
      <div className="heat-legend" aria-hidden="true">
        <span>أقل</span>{[0, 1, 2, 3, 4].map((l) => <i key={l} style={{ background: `var(--heat-${l})` }} />)}<span>أكثر</span>
      </div>
    </div>
  )
}

/* ---------- Range meter: late at the right, ahead at the left ---------- */
export function RangeMeter({ value, required, spoken }: { value: number; required: number; spoken: string }) {
  return (
    <div>
      <div className="rg" role="img" aria-label={spoken} style={{ ['--p' as string]: `${value}%`, ['--t' as string]: `${required}%` }}>
        <span className="tgt" /><span className="knob" />
      </div>
      <div className="rg-l" aria-hidden="true"><span>خلف الوتيرة</span><span>على الوتيرة</span><span>متقدّم</span></div>
    </div>
  )
}

/* ---------- Pace lines (from direction C, drawn in this language) ---------- */
/** Actual (solid, hue) against required (dashed, ink-2), cumulative %, the oldest at the right. The
 *  gap between them is filled coral when behind, the hue's soft tone when ahead. */
export function PaceLines({ actual, required, labels, hue = 'hab', height = 160, spoken }: { actual: number[]; required: number[]; labels?: string[]; hue?: Hue; height?: number; spoken: string }) {
  // The viewBox follows the container's real width, so one unit is one CSS pixel: the axis labels
  // stay 12px and the lines keep their weight at any width (a fixed viewBox scaled them with the box).
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(320)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => { const w = Math.round(el.clientWidth); if (w > 0) setW(w) }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const H = height, px = 8, top = 10, bottom = labels ? 22 : 8
  const n = Math.max(actual.length, required.length)
  if (n < 2) return <p className="t-small">لا وتيرة قبل البدء.</p>
  const mx = Math.max(...actual, ...required, 1)
  const X = (i: number) => W - px - (i * (W - 2 * px)) / (n - 1)
  const Y = (v: number) => top + (H - top - bottom) * (1 - v / mx)
  const line = (vs: number[]) => vs.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ')
  const last = actual.length - 1
  const behind = actual[last] < required[Math.min(last, required.length - 1)]
  const gapPath = `${line(actual)} ${required.slice(0, actual.length).map((_, i, a) => { const j = a.length - 1 - i; return `L${X(j).toFixed(1)} ${Y(a[j]).toFixed(1)}` }).join(' ')} Z`
  return (
    <div ref={box} className={cx('pace', hueClass(hue))}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={spoken}>
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} className="gl" x1={px} x2={W - px} y1={Y(mx * f)} y2={Y(mx * f)} />)}
        <path className={behind ? 'gap-behind' : 'gap-ahead'} d={gapPath} />
        <path className="req" d={line(required)} />
        <path className="act" d={line(actual)} />
        <line className="today" x1={X(last)} x2={X(last)} y1={top - 4} y2={H - bottom + 2} />
        <circle className="pt" cx={X(last)} cy={Y(actual[last])} r="5" />
        {/* the outer labels hug the edges (the oldest ends at the right edge, today starts at the left) */}
        {labels?.map((l, i) => <text key={i} x={X(i)} y={H - 4} direction="ltr" textAnchor={i === 0 ? 'end' : i === n - 1 ? 'start' : 'middle'}>{l}</text>)}
      </svg>
      <div className="pace-legend" aria-hidden="true"><span><i className="k-act" />الفعلي</span><span><i className="k-req" />المطلوب</span></div>
    </div>
  )
}

/* ---------- Streak dots ---------- */
export function StreakDots({ done, today, total = 7, hue = 'moo', spoken }: { done: number; today: 'done' | 'due'; total?: number; hue?: Hue; spoken: string }) {
  const items: ReactNode[] = []
  for (let i = 0; i < total; i++) {
    if (i < done) items.push(<i key={i} className="d"><Icon name="check" /></i>)
    else if (i === done) items.push(today === 'done' ? <i key={i} className="d"><Icon name="check" /></i> : <i key={i} className="now"><Icon name="plus" /></i>)
    else items.push(<i key={i} />)
  }
  return <div className={cx('streak', hueClass(hue))} role="img" aria-label={spoken}>{items}</div>
}
