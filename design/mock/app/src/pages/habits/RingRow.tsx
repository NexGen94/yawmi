/* The habits list's row, with a progress ring (glass sample: the ring-per-habit pattern of habit
   trackers, drawn in «يومي»'s own language). It is the shared HabitRow's twin: the same classes, the same
   five states, the same spoken names, plus
   - a ring around the check: today's progress toward the target (the text «3/8» beside it says the
     same, so the ring is decorative for a screen reader),
   - a micro-celebration on a tick: the ring fills, a soft pulse leaves it and the check draws in, all
     within 400ms; under reduced motion only the state changes,
   - a compact streak under the title, said in neutral words (a missing streak shows nothing). */
import { useEffect, useRef, useState } from 'react'
import type { Habit, HabitToday } from '@/data/mock'
import { WEEK_PROGRESS } from '@/data/mock'
import { useGoalOfHabit } from '@/data/links'
import { hrefOf } from '@/router/router'
import { Icon, cx, hueClass, countWord, strengthWord } from '@/ui'
import { ringPct } from './hb-progress'

export interface RingRowProps {
  habit: Habit
  today: HabitToday
  /** the streak in words («سلسلة 6 أيام»), or '' for none */
  streak?: string
  /** marks the row late (coral), with its impact sentence as the second line */
  late?: string
  disabledNote?: string
  onTick?: () => void
  onUntick?: () => void
  onStep?: () => void
  onSkip?: () => void
  onUnskip?: () => void
  onSlip?: () => void
}

function progressText(h: Habit, t: HabitToday): string {
  if (h.period === 'week') return `${(WEEK_PROGRESS[h.code] ?? 0) + (t.state === 'done' ? 1 : 0)}/${h.target}`
  if (h.kind === 'boolean') return `${t.state === 'done' || t.state === 'pending' ? 1 : 0}/1`
  return `${t.value}/${h.target}`
}

/** The ring behind the check: a track and an arc, filled clockwise in LTR and the other way in RTL. */
function CheckRing({ pct }: { pct: number }) {
  return (
    <svg className="hb-ring" viewBox="0 0 44 44" aria-hidden="true">
      <circle className="trk" cx="22" cy="22" r="19.5" />
      {pct > 0 && <circle className="val" cx="22" cy="22" r="19.5" pathLength={100} style={{ strokeDasharray: `${pct} 100` }} />}
    </svg>
  )
}

export function RingRow({ habit: h, today: t, streak, late, disabledNote, onTick, onUntick, onStep, onSkip, onUnskip, onSlip }: RingRowProps) {
  const goal = useGoalOfHabit(h.code)
  // the pulse: on for 380ms after a tick, cleared with the row
  const [pop, setPop] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const isAbstain = h.kind === 'abstain'
  const state = disabledNote ? 'disabled' : isAbstain && t.state === 'due' ? 'clean' : t.state === 'vacation' ? 'skipped' : t.state
  const hue = late ? 'late' : h.hue
  const done = t.state === 'done' || t.state === 'pending'
  const pct = ringPct(h, t)

  let sub: React.ReactNode
  if (disabledNote) sub = disabledNote
  else if (late) sub = <span className="late-t" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className="dot" aria-hidden="true" />{late}</span>
  else if (t.state === 'pending') sub = <><span className="sync"><Icon name="cloud" />بانتظار الإرسال</span><span className="sr">، محفوظة على هذا الجهاز</span></>
  else if (t.state === 'skipped') sub = <>متخطاة اليوم</>
  else if (t.state === 'vacation') sub = <>يوم راحة اليوم</>
  else if (isAbstain) sub = t.slipped ? <>انزلاق مسجَّل اليوم</> : <>نظيف اليوم · {h.schedule}</>
  else {
    const unitWord = h.period === 'week' ? 'هذا الأسبوع' : h.unit
    sub = (
      <>
        <span className="cnt n">{progressText(h, t)}</span>
        <span>{done && t.at ? `منجزة ${t.at}` : unitWord}{!done && h.period === 'day' && h.schedule !== 'كل يوم' ? ` · ${h.schedule}` : ''}</span>
      </>
    )
  }

  const title = <a className="htitle" href={hrefOf(`habits/${h.code}`)}>{h.title}<span className="sr"> · فتح التفاصيل</span></a>

  const tick = () => {
    onTick?.()
    setPop(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setPop(false), 380)
  }
  let check: React.ReactNode
  if (disabledNote) {
    check = <span className="hcheck" aria-hidden="true"><span /></span>
  } else if (isAbstain) {
    check = t.slipped
      ? <button type="button" className="hcheck" aria-label={`إلغاء الانزلاق: ${h.title}`} onClick={onUntick}><span><Icon name="x" /></span></button>
      : <button type="button" className="hact" onClick={onSlip} aria-label={`تسجيل انزلاق: ${h.title}`}>انزلاق</button>
  } else if (t.state === 'skipped' || t.state === 'vacation') {
    check = <button type="button" className="hcheck" aria-label={`إلغاء التخطي: ${h.title}`} onClick={onUnskip}><span><Icon name="dash" /></span></button>
  } else {
    check = (
      // one fixed name; the state is aria-pressed alone, as in the shared row
      <button type="button" className="hcheck hb-rc" aria-label={`تأشير: ${h.title}`} aria-pressed={done} onClick={done ? onUntick : tick}>
        <CheckRing pct={pct} />
        <span><Icon name="check" /></span>
      </button>
    )
  }

  const canStep = !disabledNote && !done && t.state === 'due' && !!h.step && (h.kind === 'count' || h.kind === 'duration') && !isAbstain
  const canSkip = !disabledNote && t.state === 'due' && !isAbstain

  return (
    <div className={cx('hrow tap hb-rr', hueClass(hue))} data-state={state} data-code={h.code} data-pop={pop ? '' : undefined}>
      <span className="htile" aria-hidden="true"><Icon name={late ? 'clock' : h.icon} /></span>
      <span className="htext">
        {title}
        <span className="hsub">{sub}</span>
      </span>
      <span className="acts">
        {canSkip && <button type="button" className="hact" onClick={onSkip} aria-label={`تخطي اليوم: ${h.title}`}>تخطي</button>}
        {canStep && <button type="button" className="hact step" onClick={onStep} aria-label={`إضافة ${countWord(h.step!, h.unit)}: ${h.title}`}>+{h.step}</button>}
        {check}
      </span>
      {!h.archived && (
        <span className="hmeta">
          {streak && <span className="hb-streak"><Icon name="flame" size="xs" />{streak}<span aria-hidden="true"> · </span></span>}
          <span className="hstr">{strengthWord(h.strength)}</span>
          {goal && <span className="hwhy"><span aria-hidden="true"> · </span>لأجل <bdi>{goal.title}</bdi></span>}
        </span>
      )}
    </div>
  )
}
