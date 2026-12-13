/* One task, one line, in the habit row's rhythm (.hrow: 68px, the row radius, the soft hue behind):
   start: the shared CheckMark (44px target, name fixed «إنجاز: …», state in aria-pressed); then the
   title (1-2 lines) and a sub-line in words: the date («اليوم»، «متأخرة يومين»، «بعد 4 أيام»), the
   estimated time (a clock and «30 د»), the priority as a flag with its word («عالية»; none for an ordinary
   task, and none once the task is done), a note mark, and the linked goal as a chip that opens the goal. «بانتظار الإرسال» with the
   cloud when the change waits for the connection. Tapping the title (its target covers the text
   column) opens the form. An overdue row has one quiet action «لليوم». */
import { TODAY, type Task } from '@/data/mock'
import { taskActions } from '@/data/tasks'
import { hrefOf } from '@/router/router'
import { CheckMark, Code, Icon, cx } from '@/ui'
import { PRIORITY_SHORT, PRIORITY_WORD, usePriority } from './tk-extra'
import { doneWord, dueWord, estimateLong, estimateShort, goalOf } from './tk-format'

export interface TaskRowProps {
  task: Task
  /** opens the form for this task (tap on the title); without it the title is plain text */
  onOpen?: (id: string) => void
  /** called before the check toggles the task (the page keeps the row in place) */
  onBeforeToggle?: (t: Task) => void
  /** hide the goal chip (the goal page, where every row is that goal's) */
  hideGoal?: boolean
  /** show «لليوم» on an overdue row (moves this one task to today) */
  showToToday?: boolean
}

export function TaskRow({ task: t, onOpen, onBeforeToggle, hideGoal, showToToday }: TaskRowProps) {
  const overdue = !t.done && !!t.due && t.due < TODAY.iso
  const g = hideGoal ? undefined : goalOf(t.goalRef)
  // done stays the state when the tick waits to be sent; the wait is its own attribute
  const state = t.done ? 'done' : 'due'
  const toggle = () => {
    onBeforeToggle?.(t)
    taskActions.toggle(t.id)
  }
  const when = t.done ? doneWord(t) : dueWord(t)
  const pri = usePriority(t.id)
  return (
    <div className={cx('hrow tk-row', overdue ? 't-late' : 't-foc')} data-state={state} data-pending={t.pending ? '' : undefined} data-task={t.id}>
      <CheckMark done={t.done} label={`إنجاز: ${t.title}`} onClick={toggle} />
      <span className="htext">
        {onOpen ? (
          <button type="button" className="htitle tk-open" aria-haspopup="dialog" onClick={() => onOpen(t.id)}>{t.title}</button>
        ) : (
          <span className="htitle">{t.title}</span>
        )}
        <span className="hsub tk-sub">
          {t.pending && <span className="sync"><Icon name="cloud" />بانتظار الإرسال<span className="sr">، محفوظة على هذا الجهاز</span></span>}
          <span className={cx('tk-when', overdue && 'late-t')}>{overdue && <span className="dot" aria-hidden="true" />}{when}</span>
          {t.estimateMin ? <span className="tk-est"><Icon name="clock" size="xs" /><span aria-hidden="true">{estimateShort(t.estimateMin)}</span><span className="sr">{`مقدّرة بـ${estimateLong(t.estimateMin)}`}</span></span> : null}
          {pri && !t.done ? <span className="tk-pri" data-p={pri}><Icon name="flag" size="xs" /><span aria-hidden="true">{PRIORITY_SHORT[pri]}</span><span className="sr">{PRIORITY_WORD[pri]}</span></span> : null}
          {t.note ? <span className="tk-note" title="فيها ملاحظة"><Icon name="note" size="xs" /><span className="sr">فيها ملاحظة</span></span> : null}
          {g && (
            <a className="tk-goal" href={hrefOf(`goals/${g.ref}`)} aria-label={`${g.title}، فتح الهدف`}>
              <Code>{g.outcome}</Code><span className="tk-goal-t">{g.title}</span>
            </a>
          )}
        </span>
      </span>
      <span className="acts">
        {showToToday && overdue && (
          <button type="button" className="hact" onClick={() => taskActions.moveDate(t.id, TODAY.iso, { text: `نُقلت إلى اليوم: ${t.title}` })} aria-label={`لليوم: ${t.title}`}>لليوم</button>
        )}
      </span>
    </div>
  )
}
