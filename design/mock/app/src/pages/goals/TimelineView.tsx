/* «الخط الزمني»: one row per outcome, named (code + name, ع11), the plan's time running from the
   right (oldest) to the left. The milestones sit on the row by date in three shapes that say their
   state without colour: filled = منجزة, a ring = مفتوحة, a coral diamond = متأخرة; a short bar is the
   outcome's own deadline. The cycles are bands under the rows, «اليوم» a line through them.
   «السنة الحالية» (default) or «الخطة كاملة» is local state, not in the URL (02-ia §1.2).
   Each mark is a link to its goal, with its sentence (and a native tooltip on hover). */
import { useState } from 'react'
import { OUTCOMES, TODAY } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { Button, Card, Code, cx } from '@/ui'
import { PLAN } from './mock-extra'
import { allMilestones, cycleStart, dayLabel, isLate, ordOf, relative, useGoals } from './model'

const YEAR = { start: PLAN.start, end: '2027-10-30' }
const FULL = { start: PLAN.start, end: PLAN.end }

export function TimelineView() {
  const [full, setFull] = useState(false)
  const layout = useLayout()
  const ms = useGoals((s) => s.milestones)
  const range = full ? FULL : YEAR
  const a = ordOf(range.start), b = ordOf(range.end)
  const pos = (iso: string) => ((ordOf(iso) - a) / (b - a)) * 100
  const inRange = (iso: string) => ordOf(iso) >= a && ordOf(iso) <= b
  const today = pos(TODAY.iso)

  // bands: the cycles in the year view, the years in the full view
  const bands: { from: number; to: number; label: string }[] = []
  if (!full) {
    for (let n = 1; ; n++) {
      const s = cycleStart(n)
      if (ordOf(s) > b) break
      const e = Math.min(ordOf(cycleStart(n + 1)) - 1, b)
      bands.push({ from: pos(s), to: ((e - a) / (b - a)) * 100, label: layout === 'phone' ? String(n) : `الدورة ${n}` })
    }
  } else {
    for (let y = 2026; y <= 2031; y++) {
      const s = y === 2026 ? range.start : `${y}-01-01`
      const e = y === 2031 ? range.end : `${y}-12-31`
      bands.push({ from: pos(s), to: pos(e), label: String(y) })
    }
  }

  const all = allMilestones(ms)
  const shownCount = all.filter((m) => inRange(m.dueIso)).length

  return (
    <Card className="gl-tl-wrap">
      <div className="gl-tl-ctl">
        <p className="t-label">{full ? `الخطة كاملة: 2026 إلى 2031 · ${shownCount} محطة` : `السنة الأولى من الخطة: الدورات ${bands.length} · ${shownCount} محطة`}</p>
        <Button variant="tonal" size="m" icon={full ? 'cal' : 'layers'} aria-pressed={full} onClick={() => setFull(!full)}>
          {full ? 'السنة الحالية' : 'الخطة كاملة'}
        </Button>
      </div>
      <div className={cx('gl-tl', layout === 'phone' && 'stack')} role="list" aria-label={full ? 'الخط الزمني للخطة كاملة' : 'الخط الزمني للسنة الحالية'}>
        <div className="gl-tl-row gl-tl-axis" aria-hidden="true">
          <span className="gl-tl-name">{full ? 'السنوات' : 'الدورات'}</span>
          <span className="gl-tl-track">
            {bands.map((bd, i) => (
              <span key={i} className={cx('gl-band', i % 2 === 1 && 'alt')} style={{ insetInlineStart: `${bd.from}%`, width: `${bd.to - bd.from}%` }}>{bd.label}</span>
            ))}
            <span className="gl-today-l" style={{ insetInlineStart: `${today}%` }}>اليوم</span>
          </span>
        </div>
        {OUTCOMES.map((o) => {
          const mine = all.filter((m) => m.outcome === o.code && inRange(m.dueIso))
          const dl = inRange(o.deadline)
          const words = mine.length ? `${mine.length} محطة في المدى` : 'لا محطات في هذا المدى'
          return (
            <div key={o.code} className="gl-tl-row" role="listitem">
              <span className="gl-tl-name"><Code>{o.code}</Code><span className="t">{o.title}</span></span>
              <span className="gl-tl-track t-hab" role="group" aria-label={`${o.code} ${o.title}: ${words}`}>
                {bands.map((bd, i) => <span key={i} className={cx('gl-band', i % 2 === 1 && 'alt')} style={{ insetInlineStart: `${bd.from}%`, width: `${bd.to - bd.from}%` }} aria-hidden="true" />)}
                <span className="gl-rule" aria-hidden="true" />
                <span className="gl-today" style={{ insetInlineStart: `${today}%` }} aria-hidden="true" />
                {dl && <span className="gl-dl" style={{ insetInlineStart: `${pos(o.deadline)}%` }} title={`موعد ${o.code}: ${dayLabel(o.deadline)}`} aria-label={`موعد المخرج ${dayLabel(o.deadline)}`} role="img" />}
                {mine.map((m) => {
                  const late = isLate(m)
                  const say = `${m.title} · ${dayLabel(m.dueIso)} · ${m.done ? 'منجزة' : late ? relative(m.dueIso) : 'مفتوحة'}`
                  return (
                    <a key={m.id} href={hrefOf(`goals/${m.goal}`)} className={cx('gl-mk', m.done ? 'done' : late ? 'late' : 'open')} style={{ insetInlineStart: `${pos(m.dueIso)}%` }} aria-label={say} title={say}>
                      <i aria-hidden="true" />
                    </a>
                  )
                })}
              </span>
            </div>
          )
        })}
      </div>
      <div className="legend gl-tl-legend" aria-hidden="true">
        <span><i className="gl-k done" />منجزة</span>
        <span><i className="gl-k open" />مفتوحة</span>
        <span><i className="gl-k late" />متأخرة</span>
        <span><i className="gl-k dl" />موعد المخرج</span>
        <span><i className="gl-k today" />اليوم</span>
      </div>
    </Card>
  )
}
