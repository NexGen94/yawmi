/* The tasks on home (research §3.2 «Home effect»), kept here so home changes by a few lines only:
   - TodayTasksCard: «مهام اليوم», up to three rows with their check, «عرض الكل (n)» → #tasks. Shown only
     when a task is due today (no empty card). A row ticked here stays until the page is left.
   - useLateItems(): the static late items with the overdue tasks joined as the «task» kind (after the
     milestones, before the habits), each linking to #tasks?scope=today.
   - LateTaskRow (the phone's late list row) and LateTaskLi (the late card line on 768/1440). */
import { useMemo, useState } from 'react'
import { LATE_ITEMS, type LateItem, type Task } from '@/data/mock'
import { overdueTasks, todayTasks, useAllTasks } from '@/data/tasks'
import { navigate, hrefOf } from '@/router/router'
import { Button, Card, CardHeader, Code, Dot, Icon, countWord } from '@/ui'
import { TaskRow } from './TaskRow'
import { dueWord, goalOf } from './tk-format'
import './tasks.css'

export function TodayTasksCard() {
  const tasks = useAllTasks()
  const [kept, setKept] = useState<string[]>([])
  const due = useMemo(() => todayTasks(tasks), [tasks])
  const rows = useMemo(() => {
    const ids = new Set(due.map((t) => t.id))
    const extra = kept.map((id) => tasks.find((t) => t.id === id)).filter((t): t is Task => !!t && !ids.has(t.id) && (t.done || t.due !== undefined))
    return [...due, ...extra].slice(0, 3)
  }, [due, kept, tasks])
  if (rows.length === 0) return null
  const n = due.length
  return (
    <Card className="tk-home">
      <CardHeader
        icon="tasks"
        hue="foc"
        title="مهام اليوم"
        sub={n ? `${countWord(n, 'مهمة')} لم تُنجز بعد` : 'أُنجزت مهام اليوم'}
        level={2}
        end={<Button variant="quiet" size="m" to="tasks" aria-label={`عرض كل المهام (${n})`}>{`عرض الكل (${n})`}</Button>}
      />
      <div className="rows">
        {rows.map((t) => (
          <TaskRow key={t.id} task={t} onOpen={(id) => navigate(`tasks?task=${id}`)} onBeforeToggle={(x) => setKept((k) => (k.includes(x.id) ? k : [...k, x.id]))} />
        ))}
      </div>
    </Card>
  )
}

/** The late items with the overdue tasks: milestones and goal pace first, then tasks, then habits. */
export function useLateItems(): LateItem[] {
  const tasks = useAllTasks()
  return useMemo(() => {
    const late: LateItem[] = overdueTasks(tasks).map((t) => {
      const g = goalOf(t.goalRef)
      return { id: `late-${t.id}`, kind: 'task', title: t.title, note: `مهمة ${dueWord(t)}`, outcome: g?.outcome, goal: t.goalRef, task: t.id }
    })
    return [...LATE_ITEMS.filter((i) => i.kind !== 'habit'), ...late, ...LATE_ITEMS.filter((i) => i.kind === 'habit')]
  }, [tasks])
}

/** The phone late list's task row: the row's rhythm in the late hue, a link to the tasks page. */
export function LateTaskRow({ item }: { item: LateItem }) {
  return (
    <a className="hrow t-late" data-state="due" href={hrefOf('tasks?scope=today')} aria-label={`${item.title}: ${item.note}، في صفحة المهام`}>
      <span className="htile" aria-hidden="true"><Icon name="tasks" /></span>
      <span className="htext">
        <span className="htitle">{item.title}</span>
        <span className="hsub late-t"><span className="dot" aria-hidden="true" />{item.note}{item.outcome && <> · <Code>{item.outcome}</Code></>}</span>
      </span>
      <span className="hcheck" aria-hidden="true"><Icon name="chev" /></span>
    </a>
  )
}

/** The late card's task line (768/1440). */
export function LateTaskLi({ item }: { item: LateItem }) {
  return (
    <div className="late-li t-late">
      <Dot hue="late" />
      <a className="tt" href={hrefOf('tasks?scope=today')}>{item.title}</a>
      <small>{item.note}{item.outcome && <> · <Code>{item.outcome}</Code></>}</small>
      <a className="hact lact" href={hrefOf('tasks?scope=today')} aria-label={`فتح المهام المتأخرة: ${item.title}`}><Icon name="chev" size="s" /></a>
    </div>
  )
}
