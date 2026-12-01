/* «تحت هذا الهدف» (features round, N4; research habits-tasks-goals.md §3.3): ONE card replaces «العادات
   المرتبطة» and «المهام». A filter «الكل · عادات · مهام» with counts (?filter=), the habits as the shared
   habit row (logged from here), the tasks as the tasks group's TaskRow (open first, the done ones folded),
   and a derived «الخطوات» line that never overwrites the plan's own number (the hero ring stays
   current/target). One quiet-tonal «إضافة» opens three choices (?add=menu): «ربط عادة قائمة» (?add=link:
   search, a checklist, the count in the footer button, a «عادة جديدة» row), «عادة جديدة» (the habit editor
   pre-linked, asked to come back here with ?return=) and «مهمة» (?add=task: the task form with this goal
   set). «تعديل» (?edit=1) shows «فكّ الربط» under each habit and «حذف» under each task, each with
   «تراجع» in its toast. A habit serves ONE goal (R8): one of another goal is listed with its goal's name
   and says it moves before it is linked. Link edits are app edits: no «معلّق · بانتظار المزامنة».
   On an outcome page the same card gathers all its goals, each row with its goal named; there is no
   «إضافة» there (a link needs one goal: the header's «عادة من هذا الهدف الكبير» stays). */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { type Goal, type Habit } from '@/data/mock'
import { findHabit, liveHabits } from '@/data/habits'
import { goalRefOf, habitsOfGoal, habitsOfOutcome, linkActions, outcomeOfHabit, useLinkedData } from '@/data/links'
import { taskActions, tasksOfGoal, type Task } from '@/data/tasks'
import { actions, useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import {
  BottomSheet, Button, Card, CardHeader, CheckMark, Code, Dialog, Disclosure, HabitRow, Icon, Segmented, TextField, Tile, Why,
  countWord, cx, usePageState,
} from '@/ui'
import { TaskFormLayer, TaskRow } from '@/pages/tasks'
import { goalOf, goalsOf, underWord, type MilestoneRow } from './model'

export type UnderScope = { kind: 'goal'; goal: Goal } | { kind: 'outcome'; code: string }
type Filter = 'all' | 'habits' | 'tasks'
type AddStep = 'menu' | 'link' | 'task'

/** The habit editor, pre-linked to this goal, asked to come back here after saving. */
export const newHabitHref = (ref: string) => `habits/new?source=goal&goal=${ref}&return=goals/${ref}`

const ADD_ID = 'gl-uadd'
const SEARCH_ID = 'gl-usearch'
// (final wave) a task added or ticked offline is kept on the device, as on the tasks page; links and
// deletes still need the connection
const OFFLINE_WHY = 'الربط وفكّ الربط والحذف تحتاج اتصالاً. التأشير وإضافة مهمة يُحفظان على هذا الجهاز.'

/* ---------- the derived «الخطوات» line ---------- */
function stepsLine(ms: MilestoneRow[], tasks: Task[], habits: Habit[]): string | null {
  const parts: string[] = []
  if (ms.length) parts.push(`المحطات ${ms.filter((m) => m.done).length} من ${ms.length}`)
  if (tasks.length) parts.push(`المهام ${tasks.filter((t) => t.done).length} من ${tasks.length}`)
  if (habits.length) parts.push(`العادات: متوسط القوة ${Math.round(habits.reduce((a, h) => a + h.strength, 0) / habits.length)}%`)
  return parts.length ? `الخطوات: ${parts.join(' · ')}` : null
}

/** The strip under a row in the card: the row's goal (outcome page) and, in edit mode, its action. */
function RowStrip({ goal, children }: { goal?: Goal; children?: ReactNode }) {
  if (!goal && !children) return null
  return (
    <div className="gl-ustrip">
      {goal && <a className="gl-ugoal" href={hrefOf(`goals/${goal.ref}`)}><Code>{goal.outcome}</Code><span>{goal.title}</span></a>}
      {children}
    </div>
  )
}

export function UnderGoalCard({ scope, milestones, filter, edit, add, setQuery }: {
  scope: UnderScope
  milestones: MilestoneRow[]
  filter?: string
  edit: boolean
  add?: string
  setQuery: (q: Record<string, string | undefined>) => void
}) {
  const page = usePageState()
  const offline = page === 'offline'
  const empty = page === 'empty'
  const layout = useLayout()
  const today = useStore((s) => s.habitToday)
  const { links, tasks: allTasks } = useLinkedData()
  const isGoal = scope.kind === 'goal'
  const ref = isGoal ? scope.goal.ref : undefined
  const goals = isGoal ? [scope.goal] : goalsOf(scope.code)
  // plain reads (cheap): useLinkedData above re-renders this card when habits, links or tasks change
  const habits = empty ? [] : isGoal ? habitsOfGoal(scope.goal.ref, links) : habitsOfOutcome(scope.code, links)
  const tasks = empty ? [] : goals.flatMap((g) => tasksOfGoal(g.ref, allTasks))
  const [editTask, setEditTask] = useState<string | null>(null)
  const f: Filter = filter === 'habits' || filter === 'tasks' ? filter : 'all'
  const open = tasks.filter((t) => !t.done)
  const done = tasks.filter((t) => t.done)
  const total = habits.length + tasks.length
  const line = stepsLine(milestones, tasks, habits)
  const where = isGoal ? 'هذا الهدف' : 'هذا الهدف الكبير'
  const sub = total ? underWord(habits.length, tasks.length) : undefined
  const addStep: AddStep | null = isGoal && (add === 'menu' || add === 'link' || add === 'task') ? add : null
  // a layer closed from a later step (the task form, the checklist) gives the focus back to «إضافة»:
  // the layer's own opener is a menu row that no longer exists
  const closeAdd = () => {
    setQuery({ add: undefined })
    // after the layer's own focus return (Radix runs it in a timeout when the layer unmounts)
    window.setTimeout(() => document.getElementById(ADD_ID)?.focus(), 60)
  }
  const showTasksToo = () => (f === 'habits' ? 'tasks' : filter)
  const addBtn = (big?: boolean) => isGoal && (
    <Button id={ADD_ID} variant="tonal" size={big ? undefined : 'm'} icon="plus" disabled={offline} aria-haspopup="dialog" aria-label="إضافة تحت هذا الهدف" onClick={() => setQuery({ add: 'menu' })}>إضافة</Button>
  )

  const habitRows = habits.map((h) => (
    <div key={h.code} className="gl-uitem">
      <HabitRow
        habit={h}
        today={today[h.code] ?? { state: 'due', value: 0 }}
        linkTitle
        onTick={() => actions.tickHabit(h.code)}
        onUntick={() => actions.untickHabit(h.code)}
        onStep={() => actions.addStep(h.code)}
        onSkip={() => actions.skipHabit(h.code)}
        onUnskip={() => actions.unskipHabit(h.code)}
        onSlip={() => actions.slipHabit(h.code)}
      />
      <RowStrip goal={isGoal ? undefined : goalOf(goalRefOf(h.code, links) ?? '')}>
        {edit && goalRefOf(h.code, links) && (
          <Button variant="quiet" size="m" icon="unlink" disabled={offline} className="gl-uact" aria-label={`فكّ الربط: ${h.title}`} onClick={() => linkActions.unlink(h.code)}>فكّ الربط</Button>
        )}
      </RowStrip>
    </div>
  ))
  const taskRow = (t: Task) => (
    <div key={t.id} className="gl-uitem">
      <TaskRow task={t} hideGoal={isGoal} onOpen={offline ? undefined : setEditTask} />
      {edit && (
        <RowStrip>
          <Button variant="quiet" size="m" icon="x" disabled={offline} className="gl-uact gl-udel" aria-label={`حذف المهمة: ${t.title}`} onClick={() => taskActions.remove(t.id)}>حذف</Button>
        </RowStrip>
      )}
    </div>
  )
  const showHabits = f !== 'tasks'
  const showTasks = f !== 'habits'
  const titled = f === 'all'

  return (
    <Card className="gl-under">
      <CardHeader icon="layers" hue="foc" title={`تحت ${where}`} sub={sub} level={2} end={total ? addBtn() || undefined : undefined} />
      {line && <p className="gl-usteps">{line}</p>}
      {total === 0 ? (
        <div className="state-msg gl-empty">
          <span className="tile t-foc"><Icon name="layers" /></span>
          <h3>{`لا شيء تحت ${where} بعد`}</h3>
          <p>{isGoal ? 'العادات للتكرار، والمهام لخطوة واحدة.' : 'تظهر هنا العادات والمهام المربوطة بأهداف هذا الهدف الكبير.'}</p>
          {addBtn(true)}
        </div>
      ) : (
        <>
          <div className="gl-ubar">
            <Segmented
              label={`ما تحت ${where}`}
              layout={layout === 'phone' ? 'fill' : 'fit'}
              value={f}
              onChange={(id) => setQuery({ filter: id === 'all' ? undefined : id })}
              options={[
                { id: 'all', label: `الكل ${total}` },
                { id: 'habits', label: `عادات ${habits.length}` },
                { id: 'tasks', label: `مهام ${tasks.length}` },
              ]}
            />
            <Button variant="quiet" size="m" icon={edit ? 'check' : 'edit'} className="gl-uedit" aria-label={`تعديل ما تحت ${isGoal ? 'الهدف' : 'الهدف الكبير'}`} aria-pressed={edit} onClick={() => setQuery({ edit: edit ? undefined : '1' })}>تعديل</Button>
          </div>
          {showHabits && (
            <section className="gl-ugroup" aria-label={titled ? undefined : 'العادات'} aria-labelledby={titled ? 'gl-uh-habits' : undefined}>
              {titled && <h3 className="gl-uh" id="gl-uh-habits">العادات</h3>}
              {habits.length === 0 ? <p className="t-label">{`لا عادات تحت ${where}.`}</p> : <div className="rows">{habitRows}</div>}
            </section>
          )}
          {showTasks && (
            <section className="gl-ugroup" aria-label={titled ? undefined : 'المهام'} aria-labelledby={titled ? 'gl-uh-tasks' : undefined}>
              {titled && <h3 className="gl-uh" id="gl-uh-tasks">المهام</h3>}
              {tasks.length === 0 ? <p className="t-label">{`لا مهام تحت ${where}.`}</p> : (
                <>
                  {open.length > 0 ? <div className="rows">{open.map(taskRow)}</div> : <p className="t-label">كل المهام منجزة.</p>}
                  {done.length > 0 && (
                    <Disclosure summary={`المنجزة ${done.length}`}>
                      <div className="rows">{done.map(taskRow)}</div>
                    </Disclosure>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
      {isGoal && <QuickTask goal={ref!} offline={offline} onAdded={() => setQuery({ filter: showTasksToo() })} />}
      {offline && <Why>{OFFLINE_WHY}</Why>}
      {addStep && addStep !== 'task' && scope.kind === 'goal' && (
        <AddLayer goal={scope.goal} step={addStep} onStep={(s) => setQuery({ add: s })} onClose={closeAdd} />
      )}
      {addStep === 'task' && (
        <TaskFormLayer open defaults={{ goalRef: ref }} onClose={closeAdd} onSaved={() => setQuery({ filter: showTasksToo() })} />
      )}
      {editTask && <TaskFormLayer open taskId={editTask} onClose={() => setEditTask(null)} />}
    </Card>
  )
}

/* ---------- the inline quick add, kept from the tasks card (research §3.3) ---------- */
function QuickTask({ goal, offline, onAdded }: { goal: string; offline: boolean; onAdded: () => void }) {
  const [title, setTitle] = useState('')
  return (
    <form className="gl-addtask" onSubmit={(e) => { e.preventDefault(); const t = title.trim(); if (t) { taskActions.add({ title: t, goalRef: goal, pending: offline || undefined }, offline ? { text: `حُفظت على هذا الجهاز: ${t}` } : {}); setTitle(''); onAdded() } }}>
      <TextField label="مهمة جديدة" placeholder="عنوان قصير" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      <Button variant="tonal" size="m" icon="plus" type="submit" disabled={!title.trim()}>إضافة مهمة</Button>
    </form>
  )
}

/* ---------- the add layer: a sheet at 390, a dialog at 768 and 1440, the same body ---------- */
function AddLayer({ goal, step, onStep, onClose }: { goal: Goal; step: 'menu' | 'link'; onStep: (s: AddStep) => void; onClose: () => void }) {
  const layout = useLayout()
  const [picked, setPicked] = useState<string[]>([])
  const { links } = useLinkedData()
  const onOpenChange = (o: boolean) => !o && onClose()
  // R8: a habit of another goal moves; an outcome-only habit («تخيّل»، «بلا مشروبات غازية») changes outcome
  const moved = picked.filter((c) => goalRefOf(c, links))
  const reOutcome = picked.filter((c) => !goalRefOf(c, links) && outcomeOfHabit(c, links) && outcomeOfHabit(c, links) !== goal.outcome)
  const linkLabel = picked.length ? `ربط ${countWord(picked.length, 'عادة', 'acc')}` : 'ربط العادات'
  const confirm = () => {
    if (!picked.length) return
    // the store's words («انتقلت العادة إلى الهدف: …»، «رُبطت عادتان بالهدف: …»); one plain link names the goal
    if (picked.length > 1) linkActions.linkMany(picked, goal.ref)
    else if (moved.length) linkActions.change(picked[0], goal.ref)
    else linkActions.link(picked[0], goal.ref, { text: `رُبطت «${habitTitle(picked[0])}» بالهدف: ${goal.title}` })
    onClose()
  }
  // focus on a step change (data-autofocus works only when the layer opens): the menu's first row, or
  // the checklist's search field
  const first = useRef<HTMLButtonElement>(null)
  const prev = useRef(step)
  useEffect(() => {
    if (prev.current === step) return
    prev.current = step
    if (step === 'menu') first.current?.focus()
    else document.getElementById(SEARCH_ID)?.focus()
  }, [step])

  let title: string, description: string, body: ReactNode, footer: ReactNode | undefined
  if (step === 'menu') {
    title = 'إضافة تحت هذا الهدف'
    description = goal.title
    body = (
      <div className="gl-addopts">
        <button ref={first} type="button" className="gl-addopt" data-autofocus onClick={() => onStep('link')}>
          <Tile icon="link" hue="hab" /><span className="grow"><b>ربط عادة قائمة</b><small>من العادات الحالية</small></span><Icon name="chev" className="gl-chev" />
        </button>
        <a className="gl-addopt" href={hrefOf(newHabitHref(goal.ref))}>
          <Tile icon="plus" hue="hab" /><span className="grow"><b>عادة جديدة</b><small>تُنشأ مرتبطة بهذا الهدف</small></span><Icon name="chev" className="gl-chev" />
        </a>
        <button type="button" className="gl-addopt" onClick={() => onStep('task')}>
          <Tile icon="tasks" hue="foc" /><span className="grow"><b>مهمة</b><small>خطوة واحدة لهذا الهدف</small></span><Icon name="chev" className="gl-chev" />
        </button>
      </div>
    )
    footer = undefined
  } else {
    title = 'ربط عادات بهذا الهدف'
    description = goal.title
    body = <LinkList goal={goal} picked={picked} setPicked={setPicked} onBack={() => onStep('menu')} />
    footer = (
      <div className="gl-ufoot">
        {moved.length > 0 && <p className="t-small gl-umove"><Icon name="info" size="xs" /><span>{`للعادة هدف واحد: الربط ينقل ${countWord(moved.length, 'عادة', 'acc')} من هدف آخر إلى هذا الهدف.`}</span></p>}
        {reOutcome.length > 0 && <p className="t-small gl-umove"><Icon name="info" size="xs" /><span>{`هدف كبير ${countWord(reOutcome.length, 'عادة', 'acc')} يصبح `}<Code>{goal.outcome}</Code>{' بدل الهدف الكبير الحالي.'}</span></p>}
        <div className="gl-acts">
          <Button variant="primary" icon="link" disabled={!picked.length} onClick={confirm}>{linkLabel}</Button>
          <Button variant="quiet" onClick={onClose}>إلغاء</Button>
        </div>
        {!picked.length && <Why>تُختار عادة واحدة على الأقل.</Why>}
      </div>
    )
  }
  return layout === 'phone'
    ? <BottomSheet open onOpenChange={onOpenChange} title={title} description={description} footer={footer}>{body}</BottomSheet>
    : <Dialog open onOpenChange={onOpenChange} title={title} description={description} footer={footer}>{body}</Dialog>
}

const habitTitle = (code: string) => findHabit(code)?.title ?? code

/** Step 2 «ربط عادة قائمة»: search, «عادة جديدة» first (dashed), then «غير مرتبطة بهدف» and «مرتبطة بهدف
 *  آخر» (each with its goal's name), each row a real checkbox drawn as the habit row's circle. */
function LinkList({ goal, picked, setPicked, onBack }: { goal: Goal; picked: string[]; setPicked: (p: string[]) => void; onBack: () => void }) {
  const [q, setQ] = useState('')
  const { links } = useLinkedData()
  const all = liveHabits().filter((h) => goalRefOf(h.code, links) !== goal.ref)
  const needle = q.trim()
  const shown = needle ? all.filter((h) => h.title.includes(needle)) : all
  const free = shown.filter((h) => !goalRefOf(h.code, links))
  const other = shown.filter((h) => goalRefOf(h.code, links))
  const toggle = (code: string) => setPicked(picked.includes(code) ? picked.filter((c) => c !== code) : [...picked, code])
  const row = (h: Habit) => {
    const on = picked.includes(h.code)
    const from = goalOf(goalRefOf(h.code, links) ?? '')
    const oc = from ? undefined : outcomeOfHabit(h.code, links)
    const changes = !!from || (!!oc && oc !== goal.outcome)
    const sub: ReactNode = from
      ? (on ? `تنتقل من «${from.title}» إلى هذا الهدف` : `مرتبطة بـ«${from.title}»`)
      : oc && oc !== goal.outcome
        ? (on ? <>{'تُحسب في '}<Code>{goal.outcome}</Code>{' بدل '}<Code>{oc}</Code></> : <>{'تُحسب في '}<Code>{oc}</Code>{` · ${h.schedule}`}</>)
        : h.schedule
    return (
      <label key={h.code} className={cx('gl-pick', on && 'on', on && changes && 'moves')}>
        <input type="checkbox" className="sr" checked={on} onChange={() => toggle(h.code)} />
        <CheckMark done={on} size="s" hue="hab" />
        <span className={`gl-hi t-${h.hue}`} aria-hidden="true"><Icon name={h.icon} size="xs" /></span>
        <span className="grow"><b>{h.title}</b><small>{sub}</small></span>
      </label>
    )
  }
  return (
    <div className="gl-link">
      <Button variant="quiet" size="m" icon="back" className="gl-uback" onClick={onBack}>الخيارات</Button>
      <TextField id={SEARCH_ID} label="بحث في العادات" type="search" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
      <a className="gl-pick new" href={hrefOf(newHabitHref(goal.ref))}>
        <span className="gl-pick-plus" aria-hidden="true"><Icon name="plus" size="s" /></span>
        <span className="grow"><b>عادة جديدة</b><small>تُنشأ مرتبطة بهذا الهدف</small></span>
      </a>
      {free.length > 0 && (
        <section className="gl-pgroup" aria-labelledby="gl-pg-free">
          <h3 id="gl-pg-free">غير مرتبطة بهدف</h3>
          {free.map(row)}
        </section>
      )}
      {other.length > 0 && (
        <section className="gl-pgroup" aria-labelledby="gl-pg-other">
          <h3 id="gl-pg-other">مرتبطة بهدف آخر</h3>
          {other.map(row)}
        </section>
      )}
      {shown.length === 0 && <p className="t-label gl-pnone">{needle ? `لا عادة باسم «${needle}». يمكن إنشاؤها من «عادة جديدة».` : 'كل العادات تحت هذا الهدف.'}</p>}
    </div>
  )
}
