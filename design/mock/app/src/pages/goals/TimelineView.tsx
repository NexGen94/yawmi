/* «الخط الزمني»: one row per outcome, named (code + name, ع11), the plan's time running from the
   right (oldest) to the left. The milestones sit on the row by date in three shapes that say their
   state without colour: filled = منجزة, a ring = مفتوحة, a coral diamond = متأخرة; a short bar is the
   outcome's own deadline. The cycles are bands under the rows, «اليوم» a line through them.
   «السنة الحالية» (default) or «الخطة كاملة» is local state, not in the URL (02-ia §1.2).
   Each mark is a link to its goal, with its sentence (and a native tooltip on hover). Its target is
   44×44 (06-review ع3، B8); marks closer than 44px on the track (measured) share ONE target, a button
   that lists them in a layer, so no two targets overlap and the marks are drawn exactly as before. */
import { useLayoutEffect, useRef, useState } from 'react'
import { OUTCOMES, TODAY } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { BottomSheet, Button, Card, Dialog, Icon, countWord, cx } from '@/ui'
import type { MilestoneRow } from './model'
import { PLAN } from './mock-extra'
import { allMilestones, cycleStart, dayLabel, isLate, ordOf, relative, useGoals } from './model'

const YEAR = { start: PLAN.start, end: '2027-10-30' }
const FULL = { start: PLAN.start, end: PLAN.end }

const HIT = 44

export function TimelineView() {
  const [full, setFull] = useState(false)
  const layout = useLayout()
  // the width of a track in CSS px: marks closer than 44px share a target
  const trackRef = useRef<HTMLSpanElement>(null)
  const [trackW, setTrackW] = useState(600)
  useLayoutEffect(() => {
    const el = trackRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setTrackW(el.offsetWidth || 600))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [group, setGroup] = useState<MilestoneRow[] | null>(null)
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
      bands.push({ from: pos(s), to: ((e - a) / (b - a)) * 100, label: layout === 'desk' ? `الدورة ${n}` : String(n) })
    }
  } else {
    for (let y = +PLAN.start.slice(0, 4); y <= +PLAN.end.slice(0, 4); y++) {
      const s = y === +PLAN.start.slice(0, 4) ? range.start : `${y}-01-01`
      const e = y === +PLAN.end.slice(0, 4) ? range.end : `${y}-12-31`
      bands.push({ from: pos(s), to: pos(e), label: String(y) })
    }
  }

  const all = allMilestones(ms)
  const shownCount = all.filter((m) => inRange(m.dueIso)).length

  return (
    <Card className="gl-tl-wrap">
      <div className="gl-tl-ctl">
        <p className="t-label">{full ? `الخطة كاملة: ${PLAN.start.slice(0, 4)} إلى ${PLAN.end.slice(0, 4)} · ${countWord(shownCount, 'محطة')}` : `السنة الأولى من الخطة: الدورات ${bands.length} · ${countWord(shownCount, 'محطة')}`}</p>
        <Button variant="tonal" size="m" icon={full ? 'cal' : 'layers'} aria-pressed={full} onClick={() => setFull(!full)}>
          {full ? 'السنة الحالية' : 'الخطة كاملة'}
        </Button>
      </div>
      <div className={cx('gl-tl', layout === 'phone' && 'stack')} role="list" aria-label={full ? 'الخط الزمني للخطة كاملة' : 'الخط الزمني للسنة الحالية'}>
        <div className="gl-tl-row gl-tl-axis" aria-hidden="true">
          <span className="gl-tl-name">{full ? 'السنوات' : 'الدورات'}</span>
          <span className="gl-tl-track" ref={trackRef}>
            {bands.map((bd, i) => (
              <span key={i} className={cx('gl-band', i % 2 === 1 && 'alt')} style={{ insetInlineStart: `${bd.from}%`, width: `${bd.to - bd.from}%` }}>{bd.label}</span>
            ))}
            <span className="gl-today-l" style={{ insetInlineStart: `${today}%` }}>اليوم</span>
          </span>
        </div>
        {OUTCOMES.map((o) => {
          const mine = all.filter((m) => m.outcome === o.code && inRange(m.dueIso))
          const dl = inRange(o.deadline)
          const words = mine.length ? `${countWord(mine.length, 'محطة')} في المدى` : 'لا محطات في هذا المدى'
          // group the marks that sit closer than one target (44px) to the previous mark of their group
          const sorted = [...mine].sort((x, y) => pos(x.dueIso) - pos(y.dueIso))
          const groups: MilestoneRow[][] = []
          for (const m of sorted) {
            const g = groups[groups.length - 1]
            if (g && ((pos(m.dueIso) - pos(g[g.length - 1].dueIso)) * trackW) / 100 < HIT) g.push(m)
            else groups.push([m])
          }
          const sayOf = (m: MilestoneRow) => `${m.title} · ${dayLabel(m.dueIso)} · ${m.done ? 'منجزة' : isLate(m) ? relative(m.dueIso) : 'مفتوحة'}`
          return (
            <div key={o.code} className="gl-tl-row" role="listitem">
              <span className="gl-tl-name"><span className="t">{o.title}</span></span>
              <span className="gl-tl-track t-hab" role="group" aria-label={`${o.title}: ${words}`}>
                {bands.map((bd, i) => <span key={i} className={cx('gl-band', i % 2 === 1 && 'alt')} style={{ insetInlineStart: `${bd.from}%`, width: `${bd.to - bd.from}%` }} aria-hidden="true" />)}
                <span className="gl-rule" aria-hidden="true" />
                <span className="gl-today" style={{ insetInlineStart: `${today}%` }} aria-hidden="true" />
                {dl && <span className="gl-dl" style={{ insetInlineStart: `${pos(o.deadline)}%` }} title={`موعد ${o.title}: ${dayLabel(o.deadline)}`} aria-label={`موعد الهدف الكبير ${dayLabel(o.deadline)}`} role="img" />}
                {groups.map((g) => {
                  if (g.length === 1) {
                    const m = g[0]
                    const say = sayOf(m)
                    return (
                      <a key={m.id} href={hrefOf(`goals/${m.goal}`)} className={cx('gl-mk', m.done ? 'done' : isLate(m) ? 'late' : 'open')} style={{ insetInlineStart: `${pos(m.dueIso)}%` }} aria-label={say} title={say}>
                        <i aria-hidden="true" />
                      </a>
                    )
                  }
                  const from = pos(g[0].dueIso), to = pos(g[g.length - 1].dueIso)
                  const say = `${countWord(g.length, 'محطة')} متقاربة: ${g.map((m) => m.title).join('، ')}`
                  return (
                    <span key={g[0].id} style={{ display: 'contents' }}>
                      {g.map((m) => (
                        <span key={m.id} className={cx('gl-mk', 'drawn', m.done ? 'done' : isLate(m) ? 'late' : 'open')} style={{ insetInlineStart: `${pos(m.dueIso)}%` }} aria-hidden="true"><i /></span>
                      ))}
                      <button type="button" className="gl-mkgrp" style={{ insetInlineStart: `${from}%`, width: `calc(${to - from}% + ${HIT}px)` }} aria-label={say} title={say} onClick={() => setGroup(g)} />
                    </span>
                  )
                })}
              </span>
            </div>
          )
        })}
      </div>
      {(() => {
        const L = layout === 'phone' ? BottomSheet : Dialog
        return (
          <L open={!!group} onOpenChange={(o) => !o && setGroup(null)} title={group ? countWord(group.length, 'محطة') : ''} description="محطات متقاربة على الخط الزمني">
            <ul className="gl-mklist">
              {group?.map((m) => (
                <li key={m.id}>
                  <a className="list-row" href={hrefOf(`goals/${m.goal}`)}>
                    <span className={cx('gl-mk', 'drawn', 'inline', m.done ? 'done' : isLate(m) ? 'late' : 'open')} aria-hidden="true"><i /></span>
                    <span className="grow"><b>{m.title}</b><span className="t-small" style={{ display: 'block' }}>{`${dayLabel(m.dueIso)} · ${m.done ? 'منجزة' : isLate(m) ? relative(m.dueIso) : 'مفتوحة'}`}</span></span>
                    <Icon name="chev" className="muted" />
                  </a>
                </li>
              ))}
            </ul>
          </L>
        )
      })()}
      <div className="legend gl-tl-legend" aria-hidden="true">
        <span><i className="gl-k done" />منجزة</span>
        <span><i className="gl-k open" />مفتوحة</span>
        <span><i className="gl-k late" />متأخرة</span>
        <span><i className="gl-k dl" />موعد الهدف الكبير</span>
        <span><i className="gl-k today" />اليوم</span>
      </div>
    </Card>
  )
}
