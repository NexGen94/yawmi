/* The tasks on home (research §3.2 «Home effect»), kept here so home changes by a few lines only:
   - TodayTasksCard: «مهام اليوم», up to three rows with their check, «عرض الكل (n)» → #tasks. Shown only
     when a task is due today (no empty card). A row ticked here stays until the page is left.
   - useLateItems(): the static late items with the overdue tasks joined as the «task» kind (after the
     milestones, before the habits), each linking to #tasks?scope=today.
   - LateTaskRow (the phone's late list row) and LateTaskLi (the late card line on 768/1440). */
import { useMemo, useState } from 'react'
import { LATE_ITEMS, type LateItem, type Task } from '@/data/mock'
import { daysFromToday, overdueTasks, todayTasks, useAllTasks } from '@/data/tasks'
import { useLiveHabits } from '@/data/habits'
import { navigate, hrefOf } from '@/router/router'
import { Button, Card, CardHeader, Code, Dot, Icon, countWord } from '@/ui'
import { TaskRow } from './TaskRow'
import { dueWord, goalOf } from './tk-format'
import './tasks.css'

export function TodayTasksCard() {
  const tasks = useAllTasks()
  // at the first tick the order of the rows is kept, so a ticked row stays where it was (and is not
  // cut by the three-row limit); tasks due later today join at the end
  const [snap, setSnap] = useState<{ order: string[]; kept: string[] }>({ order: [], kept: [] })
  const due = useMemo(() => todayTasks(tasks), [tasks])
  const rows = useMemo(() => {
    const ids = due.map((t) => t.id)
    const order = [...snap.order.filter((id) => ids.includes(id) || snap.kept.includes(id)), ...ids.filter((id) => !snap.order.includes(id))]
    // up to three OPEN rows, plus the rows ticked here (kept in place): ticking the three visible ones
    // brings the fourth open task in (it stayed hidden behind them before)
    let open = 0
    return order.map((id) => tasks.find((t) => t.id === id)).filter((t): t is Task => !!t).filter((t) => {
      if (!t.done && open < 3) { open++; return true }
      return t.done && snap.kept.includes(t.id)
    })
  }, [due, snap, tasks])
  const keep = (x: Task) => setSnap((s) => ({ order: s.order.length ? s.order : due.map((t) => t.id), kept: s.kept.includes(x.id) ? s.kept : [...s.kept, x.id] }))
  if (rows.length === 0) return null
  const n = due.length
  return (
    <Card className="tk-home">
      <CardHeader
        icon="tasks"
        hue="foc"
        title="مهام اليوم"
        sub={n ? `${countWord(n, 'مهمة')} ${n === 2 ? 'لم تُنجزا' : 'لم تُنجز'} بعد` : 'أُنجزت مهام اليوم'}
        level={2}
        end={<Button variant="quiet" size="m" to="tasks" aria-label={`عرض الكل (${n}) في صفحة المهام`}>{`عرض الكل (${n})`}</Button>}
      />
      <div className="rows">
        {rows.map((t) => (
          <TaskRow key={t.id} task={t} onOpen={(id) => navigate(`tasks?task=${id}`)} onBeforeToggle={keep} />
        ))}
      </div>
    </Card>
  )
}

/** The late items with the overdue tasks, the most late first (days past the date; a pace item without
 *  a date last); at equal lateness milestones, then tasks, then habits. A late habit that is archived or
 *  gone is left out, so the count says the rows. */
export function useLateItems(): LateItem[] {
  const tasks = useAllTasks()
  const habits = useLiveHabits()
  return useMemo(() => {
    const late: LateItem[] = overdueTasks(tasks).map((t) => {
      const g = goalOf(t.goalRef)
      return { id: `late-${t.id}`, kind: 'task', title: t.title, note: `مهمة ${dueWord(t)}`, outcome: g?.outcome, goal: t.goalRef, task: t.id, lateDays: -daysFromToday(t.due!) }
    })
    const live = new Set(habits.map((h) => h.code))
    const order: Record<LateItem['kind'], number> = { milestone: 0, goal_pace: 0, task: 1, habit: 2 }
    return [...LATE_ITEMS.filter((i) => i.kind !== 'habit'), ...late, ...LATE_ITEMS.filter((i) => i.kind === 'habit' && i.habit && live.has(i.habit))]
      .sort((a, b) => (b.lateDays ?? 0) - (a.lateDays ?? 0) || order[a.kind] - order[b.kind])
  }, [tasks, habits])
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
