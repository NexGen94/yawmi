/* One habit, one line, one primary action (the check), and its quick actions beside it:
   «+5» for a count or duration habit, «تخطي» always one tap away (8px from the check).
   The five states of the board: due · done · pending (offline, waiting to be sent) · skipped · late.
   Plus: abstain (a slip button instead of a check), and disabled (not scheduled today). */
import { useState } from 'react'
import type { Habit, HabitToday, IconName } from '@/data/mock'
import { WEEK_PROGRESS } from '@/data/mock'
import { useGoalOfHabit } from '@/data/links'
import { hrefOf } from '@/router/router'
import { Icon } from './Icon'
import { cx, hueClass } from './primitives'
import { countWord, strengthWord } from './words'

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
  /** links the habit's detail page (#habits/<code>): (features round, N2) the whole row is the
   *  target, its action buttons stay above the link and act without navigating, and the link's name
   *  ends «فتح التفاصيل». The quick log passes no `linkTitle` (its rows only log). */
  linkTitle?: boolean
  /** hides «تخطي» and «+n» (a compact list, e.g. the quick-log sheet) */
  compact?: boolean
  /** the row cannot be logged today: says why on the second line */
  disabledNote?: string
  /** the phone home's dense row (60px, one-line title: the board's row) */
  dense?: boolean
  /** a short visible title for a dense row (HABIT_SHORT); the full title stays in the spoken name */
  shortTitle?: string
  /** (features round, Task 7) ONE small extra action in the row's actions area, before «تخطي»: a link
   *  (e.g. the meditation habit's «بدء جلسة تأمل» → `meditate`). Icon-only, 44px, its name is
   *  `${label}: ${habit.title}`. Hidden in a compact row and a row that cannot be logged today. */
  extraAction?: { to: string; label: string; icon: IconName }
  /** (م1، م7، W8) a third line: the habit's strength in words («قوية بنسبة 72%») and the goal it serves («لأجل …»).
   *  Off in a compact row (the quick log). */
  info?: boolean
}

function progressText(h: Habit, t: HabitToday): string {
  if (h.period === 'week') return `${(WEEK_PROGRESS[h.code] ?? 0) + (t.state === 'done' ? 1 : 0)}/${h.target}`
  if (h.kind === 'boolean') return `${t.state === 'done' || t.state === 'pending' ? 1 : 0}/1`
  return `${t.value}/${h.target}`
}

export function HabitRow({ habit: h, today: t, late, onTick, onUntick, onStep, onSkip, onUnskip, onSlip, linkTitle, compact, disabledNote, dense, shortTitle, extraAction, info }: HabitRowProps) {
  const goal = useGoalOfHabit(h.code)
  // (م11، W8) a calm celebration after a tick: a soft ring and a small pop, a still ring under reduced motion
  const [cele, setCele] = useState(false)
  const tap = !!linkTitle
  const isAbstain = h.kind === 'abstain'
  const state = disabledNote ? 'disabled' : isAbstain && t.state === 'due' ? 'clean' : t.state === 'vacation' ? 'skipped' : t.state
  const hue = late ? 'late' : h.hue
  const done = t.state === 'done' || t.state === 'pending'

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

  // a short visible title keeps the full one in the name (it starts with the visible word: 2.5.3)
  const titleText = shortTitle && shortTitle !== h.title ? <>{shortTitle}<span className="sr"> · {h.title}</span></> : h.title
  const title = linkTitle
    ? <a className="htitle" href={hrefOf(`habits/${h.code}`)} title={shortTitle ? h.title : undefined}>{titleText}{tap && <span className="sr"> · فتح التفاصيل</span>}</a>
    : <span className="htitle" title={shortTitle ? h.title : undefined}>{titleText}</span>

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
      // one fixed name; the state is aria-pressed alone (it was said twice before: 06-review ن13، C10)
      <button type="button" className="hcheck" aria-label={`تأشير: ${h.title}`} aria-pressed={done} onClick={done ? onUntick : () => { onTick?.(); setCele(true); window.setTimeout(() => setCele(false), 1300) }}>
        <span><Icon name="check" /></span>
      </button>
    )
  }

  const canStep = !compact && !disabledNote && !done && t.state === 'due' && !!h.step && (h.kind === 'count' || h.kind === 'duration') && !isAbstain
  const canSkip = !compact && !disabledNote && t.state === 'due' && !isAbstain

  return (
    <div className={cx('hrow', dense && 'dense', tap && 'tap', cele && 'cele', hueClass(hue))} data-state={state} data-code={h.code}>
      <span className="htile" aria-hidden="true"><Icon name={late ? 'clock' : h.icon} /></span>
      <span className="htext">
        {title}
        <span className="hsub">{sub}</span>
      </span>
      <span className="acts">
        {extraAction && !compact && !disabledNote && (
          <a className="hact go" href={hrefOf(extraAction.to)} aria-label={`${extraAction.label}: ${h.title}`} title={extraAction.label}><Icon name={extraAction.icon} size="s" /></a>
        )}
        {canSkip && <button type="button" className="hact" onClick={onSkip} aria-label={`تخطي اليوم: ${h.title}`}>تخطي</button>}
        {canStep && <button type="button" className="hact step" onClick={onStep} aria-label={`إضافة ${countWord(h.step!, h.unit)}: ${h.title}`}>+{h.step}</button>}
        {check}
      </span>
      {info && !compact && !h.archived && (
        <span className="hmeta">
          <span className="hstr">{strengthWord(h.strength)}</span>
          {goal && <span className="hwhy"><span aria-hidden="true"> · </span>لأجل <bdi>{goal.title}</bdi></span>}
        </span>
      )}
    </div>
  )
}
