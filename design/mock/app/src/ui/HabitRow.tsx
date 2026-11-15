/* One habit, one line, one primary action (the check), and its quick actions beside it:
   «+5» for a count or duration habit, «تخطي» always one tap away (8px from the check).
   The five states of the board: due · done · pending (offline, waiting to be sent) · skipped · late.
   Plus: abstain (a slip button instead of a check), and disabled (not scheduled today). */
import type { Habit, HabitToday } from '@/data/mock'
import { WEEK_PROGRESS } from '@/data/mock'
import { hrefOf } from '@/router/router'
import { Icon } from './Icon'
import { cx, hueClass } from './primitives'

export interface HabitRowProps {
  habit: Habit
  today: HabitToday
  /** marks the row late (coral), with its impact sentence as the second line */
  late?: string
  onTick?: () => void
  onUntick?: () => void
  onStep?: () => void
  onSkip?: () => void
  onUnskip?: () => void
  onSlip?: () => void
  /** links the title to the habit's detail page (#habits/<code>) */
  linkTitle?: boolean
  /** hides «تخطي» and «+n» (a compact list, e.g. the quick-log sheet) */
  compact?: boolean
  /** the row cannot be logged today: says why on the second line */
  disabledNote?: string
}

function progressText(h: Habit, t: HabitToday): string {
  if (h.period === 'week') return `${(WEEK_PROGRESS[h.code] ?? 0) + (t.state === 'done' ? 1 : 0)}/${h.target}`
  if (h.kind === 'boolean') return `${t.state === 'done' || t.state === 'pending' ? 1 : 0}/1`
  return `${t.value}/${h.target}`
}

export function HabitRow({ habit: h, today: t, late, onTick, onUntick, onStep, onSkip, onUnskip, onSlip, linkTitle, compact, disabledNote }: HabitRowProps) {
  const isAbstain = h.kind === 'abstain'
  const state = disabledNote ? 'disabled' : isAbstain && t.state === 'due' ? 'clean' : t.state === 'vacation' ? 'skipped' : t.state
  const hue = late ? 'late' : h.hue
  const done = t.state === 'done' || t.state === 'pending'

  let sub: React.ReactNode
  if (disabledNote) sub = disabledNote
  else if (late) sub = <span className="late-t" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><span className="dot" aria-hidden="true" />{late}</span>
  else if (t.state === 'pending') sub = <><span className="sync"><Icon name="cloud" />بانتظار الإرسال</span><span className="sr">، محفوظة على هذا الجهاز</span></>
  else if (t.state === 'skipped') sub = <>تُخطّيت اليوم</>
  else if (t.state === 'vacation') sub = <>إجازة اليوم</>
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

  const title = linkTitle ? <a className="htitle" href={hrefOf(`habits/${h.code}`)}>{h.title}</a> : <span className="htitle">{h.title}</span>

  // the primary action of the row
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
      <button type="button" className="hcheck" aria-label={`${done ? 'إلغاء تأشير' : 'تأشير'}: ${h.title}`} aria-pressed={done} onClick={done ? onUntick : onTick}>
        <span><Icon name="check" /></span>
      </button>
    )
  }

  const canStep = !compact && !disabledNote && !done && t.state === 'due' && !!h.step && (h.kind === 'count' || h.kind === 'duration') && !isAbstain
  const canSkip = !compact && !disabledNote && t.state === 'due' && !isAbstain

  return (
    <div className={cx('hrow', hueClass(hue))} data-state={state} data-code={h.code}>
      <span className="htile" aria-hidden="true"><Icon name={late ? 'clock' : h.icon} /></span>
      <span className="htext">
        {title}
        <span className="hsub">{sub}</span>
      </span>
      <span className="acts">
        {canSkip && <button type="button" className="hact" onClick={onSkip} aria-label={`تخطي اليوم: ${h.title}`}>تخطي</button>}
        {canStep && <button type="button" className="hact step" onClick={onStep} aria-label={`إضافة ${h.step} ${h.unit}: ${h.title}`}>+{h.step}</button>}
        {check}
      </span>
    </div>
  )
}
