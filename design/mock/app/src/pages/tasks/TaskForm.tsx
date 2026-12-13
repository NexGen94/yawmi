/* Create / edit a task: a glass sheet at 390, a solid dialog at 768 and 1440 (the indicator layer's
   pattern). Fields (research §3.2, R11): العنوان (required, 200) · الموعد (chips اليوم، غداً، هذا
   الأسبوع، بلا موعد, and a day of choice) · المدة المقدّرة (15 · 30 · 60 · 90 · 120 د · بلا) · الأولوية
   (عالية · متوسطة · منخفضة · بلا: a flag with its word) · الهدف
   (optional, a searchable list; «بلا هدف» first) · ملاحظة (500). Footer: «حفظ المهمة» (the layer's one
   primary) · «إلغاء» · in edit mode «حذف المهمة»: deletion is reversible with the toast's «تراجع» (R9),
   so there is no confirm dialog. Offline the change is kept on the device («بانتظار الإرسال»). */
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { TODAY, type Task } from '@/data/mock'
import { DUE_CHIPS, TASK_ESTIMATES, TASK_NOTE_MAX, TASK_TITLE_MAX, findTask, taskActions, useAllTasks } from '@/data/tasks'
import { useLayout } from '@/mock/layout'
import { BottomSheet, Button, Chip, Chips, Code, Dialog, Icon, TextArea, TextField, usePageState } from '@/ui'
import { PRIORITIES, priorityOf, setPriority, type Priority } from './tk-extra'
import { estimateLong, estimateShort, goalChoices, goalOf, outcomeTitle, scopeWordOf } from './tk-format'
import { MONTHS } from '@/ui/words'

export interface TaskFormLayerProps {
  /** the layer is open */
  open: boolean
  /** edit this task; omitted = a new task */
  taskId?: string
  /** a new task's starting values (the page's scope date, the goal of ?goal= or of the goal page) */
  defaults?: Partial<Pick<Task, 'due' | 'goalRef' | 'title'>>
  /** closes the layer (Escape, the scrim, «إلغاء», after saving or deleting) */
  onClose: () => void
  /** the goal is fixed (the goal page): the picker is replaced by its name */
  lockGoal?: boolean
  /** after a save: the id of the task saved */
  onSaved?: (id: string) => void
}

export function TaskFormLayer({ open, taskId, defaults, onClose, lockGoal, onSaved }: TaskFormLayerProps) {
  const layout = useLayout()
  const tasks = useAllTasks()
  // the last task seen under this id: after «حذف المهمة» the layer keeps showing it while it closes
  // (it said «لا توجد مهمة بهذا الرابط» for a frame before)
  const last = useRef<Task | undefined>(undefined)
  const live = taskId ? findTask(taskId, tasks) : undefined
  // a fresh open starts from what is there now: re-opening a deleted id says «لا توجد مهمة» (it showed
  // the deleted task's form from the kept copy before)
  const wasOpen = useRef(false)
  if (open && !wasOpen.current) last.current = live
  wasOpen.current = open
  if (live) last.current = live
  const task = live ?? (taskId && last.current?.id === taskId ? last.current : undefined)
  const editing = !!task
  const formId = useId()
  const title = taskId ? 'تعديل المهمة' : 'مهمة جديدة'
  const missing = !!taskId && !task
  const footer = missing ? undefined : (
    <div className="tk-form-acts">
      <Button variant="primary" icon="check" type="submit" form={formId}>حفظ المهمة</Button>
      <Button variant="quiet" onClick={onClose}>إلغاء</Button>
      {editing && (
        <Button variant="danger" className="tk-del" onClick={() => { taskActions.remove(task.id); onClose() }}>حذف المهمة</Button>
      )}
    </div>
  )
  const body = missing ? (
    <div className="state-msg"><span className="tile t-ink"><Icon name="search" /></span><h3>لا توجد مهمة بهذا الرابط</h3><p>ربما حُذفت. المهام كلها في القائمة.</p></div>
  ) : (
    <TaskForm key={taskId ?? 'new'} id={formId} task={task} defaults={defaults} lockGoal={lockGoal} onDone={(id) => { onSaved?.(id); onClose() }} />
  )
  const change = (o: boolean) => { if (!o) onClose() }
  return layout === 'phone'
    ? <BottomSheet open={open} onOpenChange={change} title={title} footer={footer}>{body}</BottomSheet>
    : <Dialog open={open} onOpenChange={change} title={title} footer={footer}>{body}</Dialog>
}

function TaskForm({ id, task, defaults, lockGoal, onDone }: { id: string; task?: Task; defaults?: TaskFormLayerProps['defaults']; lockGoal?: boolean; onDone: (id: string) => void }) {
  const offline = usePageState() === 'offline'
  const [title, setTitle] = useState(task?.title ?? defaults?.title ?? '')
  const [due, setDue] = useState<string | undefined>(task ? task.due : defaults?.due)
  const [est, setEst] = useState<number | undefined>(task?.estimateMin)
  const [goal, setGoal] = useState<string | undefined>(task ? task.goalRef : defaults?.goalRef)
  const [pri, setPri] = useState<Priority | undefined>(task ? priorityOf(task.id) : undefined)
  const [note, setNote] = useState(task?.note ?? '')
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | undefined>()
  const titleId = useId()

  // the chosen goal sits right after «بلا هدف», so an edit shows its link without scrolling
  const [first] = useState(goal)
  const choices = useMemo(() => {
    const list = goalChoices(goal)
    const i = list.findIndex((x) => x.ref === first)
    return i > 0 ? [list[i], ...list.slice(0, i), ...list.slice(i + 1)] : list
  }, [goal, first])
  const orig = task?.estimateMin
  const estimates = orig && !TASK_ESTIMATES.includes(orig) ? [...TASK_ESTIMATES, orig].sort((a, b) => a - b) : TASK_ESTIMATES
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    if (!s) return choices
    return choices.filter((g) => g.title.includes(s) || outcomeTitle(g.outcome).includes(s))
  }, [choices, q])
  const chipOn = DUE_CHIPS.find((c) => c.due === due)?.id

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const t = title.trim()
    if (!t) {
      setErr('العنوان مطلوب: كلمة أو كلمتان تكفيان.')
      document.getElementById(titleId)?.focus()
      return
    }
    const fields = { title: t, due, estimateMin: est, goalRef: goal, note: note.trim() || undefined }
    if (task) {
      taskActions.edit(task.id, { ...fields, pending: offline || task.pending || undefined }, offline ? { text: `حُفظت على هذا الجهاز: ${t}` } : {})
      setPriority(task.id, pri)
      onDone(task.id)
    } else {
      const nid = taskActions.add({ ...fields, pending: offline || undefined }, { text: offline ? `حُفظت على هذا الجهاز: ${t}` : `أُضيفت مهمة إلى «${scopeWordOf(due)}»: ${t}` })
      setPriority(nid, pri)
      onDone(nid)
    }
  }

  const g = goalOf(goal)
  return (
    <form id={id} className="tk-form" onSubmit={submit} noValidate>
      <div>
        <TextField
          id={titleId}
          label="العنوان"
          value={title}
          maxLength={TASK_TITLE_MAX}
          required
          autoComplete="off"
          data-autofocus=""
          hint={err ? undefined : 'ما يتكرر يُضاف عادة، لا مهمة.'}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? `${titleId}-e` : `${titleId}-h`}
          onChange={(e) => { setTitle(e.target.value); if (err) setErr(undefined) }}
        />
        {err && <span className="field-err" id={`${titleId}-e`} role="alert"><Icon name="alert" size="xs" />{err}</span>}
      </div>
      <fieldset className="tk-fs">
        <legend className="field-l">الموعد</legend>
        <Chips label="الموعد">
          {DUE_CHIPS.map((c) => <Chip key={c.id} on={chipOn === c.id} onClick={() => setDue(c.due)}>{c.label}</Chip>)}
        </Chips>
        <DueDate value={due} onChange={setDue} />
      </fieldset>
      <fieldset className="tk-fs">
        <legend className="field-l">المدة المقدّرة <span className="field-opt">اختيارية</span></legend>
        <Chips label="المدة المقدّرة">
          {estimates.map((m) => <Chip key={m} on={est === m} label={`${estimateShort(m)} (${estimateLong(m)})`} onClick={() => setEst(m)}><span className="n">{estimateShort(m)}</span></Chip>)}
          <Chip on={est === undefined} onClick={() => setEst(undefined)}>بلا</Chip>
        </Chips>
      </fieldset>
      <fieldset className="tk-fs">
        <legend className="field-l">الأولوية <span className="field-opt">اختيارية</span></legend>
        <Chips label="الأولوية">
          {PRIORITIES.map((x) => <Chip key={x.id} on={pri === x.id} onClick={() => setPri(x.id)}><Icon name="flag" size="s" />{x.short}</Chip>)}
          <Chip on={pri === undefined} onClick={() => setPri(undefined)}>بلا</Chip>
        </Chips>
      </fieldset>
      {lockGoal ? (
        g && <p className="tk-locked"><span className="field-l">الهدف</span><span><Code>{g.outcome}</Code> {g.title}</span></p>
      ) : (
        <fieldset className="tk-fs">
          <legend className="field-l">الهدف <span className="field-opt">اختياري</span></legend>
          {/* Enter here searches; it must not submit the form (it saved the task before) */}
          <TextField label="بحث في الأهداف" type="search" placeholder="عنوان الهدف أو الهدف الكبير" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
          <ul className="tk-goals" aria-label="الأهداف">
            <li>
              <button type="button" className="tk-goal-opt" aria-pressed={!goal} onClick={() => setGoal(undefined)}>
                <span className="tk-goal-opt-t">بلا هدف</span>
                <span className="t-small">مهمة حرة</span>
                {!goal && <Icon name="check" size="s" />}
              </button>
            </li>
            {shown.map((x) => (
              <li key={x.ref}>
                <button type="button" className="tk-goal-opt" aria-pressed={goal === x.ref} onClick={() => setGoal(x.ref)}>
                  <span className="tk-goal-opt-t"><Code>{x.outcome}</Code><span>{x.title}</span></span>
                  <span className="t-small">{outcomeTitle(x.outcome)}</span>
                  {goal === x.ref && <Icon name="check" size="s" />}
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="t-small tk-nomatch">لا هدف بهذا الاسم. «بلا هدف» متاح دائماً.</p>}
        </fieldset>
      )}
      <TextArea label="ملاحظة (اختيارية)" value={note} maxLength={TASK_NOTE_MAX} rows={3} onChange={(e) => setNote(e.target.value)} hint={`${note.length} من ${TASK_NOTE_MAX} حرف`} />
      {offline && <p className="t-small tk-offnote"><Icon name="cloud-off" size="xs" /> بلا اتصال: الحفظ يبقى على هذا الجهاز بعلامة «بانتظار الإرسال»، ويُرسل عند عودة الاتصال.</p>}
    </form>
  )
}

/** «يوم محدد» (gate B): the date in the app's words («15 نوفمبر 2026») on a field-styled button that opens the
 *  system date picker (`showPicker`), instead of the native field that shows «11/15/2026» in the US order.
 *  One Tab stop, Enter or Space opens it, 44 high. The native input stays under the button, out of the tab
 *  order and hidden from screen readers, only to host the picker. */
function DueDate({ value, onChange }: { value?: string; onChange: (iso?: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const lid = useId()
  const words = value ? `${+value.slice(8, 10)} ${MONTHS[+value.slice(5, 7) - 1]} ${value.slice(0, 4)}` : 'بلا تاريخ'
  const open = () => {
    const el = input.current
    if (!el) return
    try { el.showPicker() } catch { el.focus(); el.click() }
  }
  return (
    <div className="tk-date">
      <span className="field-l" id={lid}>يوم محدد</span>
      <button type="button" className="field tk-datebtn" aria-labelledby={lid} aria-describedby={`${lid}-v`} aria-haspopup="dialog" onClick={open}>
        <Icon name="cal" size="s" />
        <span id={`${lid}-v`} className="n">{words}</span>
      </button>
      <input ref={input} className="tk-datein" type="date" tabIndex={-1} aria-hidden="true" value={value ?? ''} min={TODAY.cycle.startIso} onChange={(e) => onChange(e.target.value || undefined)} />
    </div>
  )
}

