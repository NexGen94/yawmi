/* المهام (N3, research §3.2): one-time tasks, a sibling of the habits list (same header, filter recipe,
   row rhythm, sheet/dialog pattern). Scopes اليوم · القادمة · بلا موعد · المنجزة with counts (?scope=),
   a «تجميع بالهدف» toggle (?group=goal), a goal filter (?goal=<ref>, or «free»), the form (?new=1,
   ?task=<id>; opening adds a history step so Back closes it).
   «اليوم» = the overdue section on top (late hue, «نقل الكل إلى اليوم», «لليوم» per row), then today.
   A row ticked here stays in place until the scope, grouping or filter changes (the habits list rule);
   it counts in «المنجزة» at once and the toast has «تراجع».
   The ONE primary is «مهمة جديدة»; the quick add's «إضافة» is tonal.
   1440: two columns (filters + quick add + list in one card | ملخص, الأهداف). 768: one column, the two
   side cards below. 390: one column. Offline: adding, editing and ticking are kept on the device
   («بانتظار الإرسال»). */
import { withHijri } from '@/lib/hijri'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { TODAY, type Task } from '@/data/mock'
import {
  DUE_CHIPS, TASK_SCOPES, TASK_TITLE_MAX, daysFromToday, findTask, overdueTasks, taskActions, taskBuckets, tasksOfScope, useAllTasks,
  type TaskScope,
} from '@/data/tasks'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  Badge, Button, Card, CardHeader, Chip, Chips, Code, GroupHeader, Icon, Segmented, Skeleton, StatNumber, Stats, StateFrame,
  TextField, countWord, cx,
} from '@/ui'
import { TaskFormLayer } from './TaskForm'
import { TaskRow } from './TaskRow'
import {
  DEFAULT_CHIP, SCOPE_EMPTY, estimateLong, goalOf, goalSections, lateWord, openWord, scopeWordOf, sectionsOf, type Section,
} from './tk-format'
import './tasks.css'

const parseScope = (v?: string): TaskScope => (TASK_SCOPES.some((s) => s.id === v) ? (v as TaskScope) : 'today')
const SCOPE_LABEL = Object.fromEntries(TASK_SCOPES.map((s) => [s.id, s.label])) as Record<TaskScope, string>

export default function TasksPage({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const { pageState } = useMock()
  const offline = pageState === 'offline'
  const tasks = useAllTasks()
  const scope = parseScope(query.scope)
  const byGoal = query.group === 'goal'
  const goalFilter = query.goal && (query.goal === 'free' || goalOf(query.goal)) ? query.goal : undefined
  const empty = pageState === 'empty'

  /* ---------- the form (in the URL) ---------- */
  const pushed = useRef(false)
  const formOpen = query.new === '1' || !!query.task
  const openForm = (key: 'new' | 'task', value: string) => {
    const q = { ...query, new: undefined, task: undefined, [key]: value } as Record<string, string | undefined>
    const qs = Object.entries(q).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('&')
    pushed.current = true
    navigate(`tasks?${qs}`)
  }
  const closeForm = () => {
    if (pushed.current) { pushed.current = false; history.back() } else setQuery({ new: undefined, task: undefined })
  }
  const openNew = () => openForm('new', '1')
  const openTask = (id: string) => openForm('task', id)

  /* ---------- rows ---------- */
  const inGoal = (t: Task) => !goalFilter || (goalFilter === 'free' ? !t.goalRef : t.goalRef === goalFilter)
  const filtered = useMemo(() => tasks.filter(inGoal), [tasks, goalFilter]) // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => taskBuckets(tasks), [tasks])
  const counts: Record<TaskScope, number> = useMemo(() => {
    const b = taskBuckets(filtered)
    return { today: b.overdue.length + b.today.length, upcoming: b.upcoming.length, nodate: b.nodate.length, done: b.done.length }
  }, [filtered])

  // ticked rows stay in place until the scope, the grouping or the filter changes
  const key = `${scope}|${byGoal}|${goalFilter ?? ''}`
  const [kept, setKept] = useState<{ key: string; snap: Map<string, Task> }>({ key, snap: new Map() })
  const snap = kept.key === key ? kept.snap : new Map<string, Task>()
  const keep = (t: Task) => setKept((k) => {
    const m = new Map(k.key === key ? k.snap : [])
    if (!m.has(t.id)) m.set(t.id, t)
    return { key, snap: m }
  })
  const rows = useMemo(() => {
    const list = tasksOfScope(scope, filtered)
    const ids = new Set(list.map((t) => t.id))
    for (const id of snap.keys()) {
      const live = findTask(id, filtered)
      if (live && !ids.has(id)) { list.push(live); ids.add(id) }
    }
    return list
  }, [scope, filtered, snap])
  const sections: (Section & { goalRef?: string })[] = byGoal
    ? goalSections(rows, snap, scope).map((s) => ({ ...s, goalRef: s.goal?.ref }))
    : sectionsOf(scope, rows, snap)
  const lateNow = overdueTasks(filtered)

  const choose = (next: { scope?: TaskScope; group?: boolean; goal?: string | null }) => {
    setKept({ key: '', snap: new Map() })
    setQuery({
      scope: next.scope ?? (scope === 'today' ? undefined : scope),
      group: (next.group ?? byGoal) ? 'goal' : undefined,
      goal: next.goal === null ? undefined : next.goal ?? goalFilter,
    })
  }

  /* ---------- pieces ---------- */
  const open = all.overdue.length + all.today.length + all.upcoming.length + all.nodate.length
  const meta = empty ? 'لا مهام بعد' : all.overdue.length ? `${openWord(open)} · ${lateWord(all.overdue.length)}` : openWord(open)
  const newBtn = <Button variant="primary" icon="plus" size={layout === 'phone' ? 'm' : undefined} onClick={openNew} aria-haspopup="dialog">مهمة جديدة</Button>
  const header = <PageHeader title="المهام" meta={meta} actions={layout === 'phone' ? undefined : newBtn} />
  const two = layout !== 'phone'

  const g = goalFilter && goalFilter !== 'free' ? goalOf(goalFilter) : undefined
  const filters = (
    <div className="tk-filters" role="group" aria-label="ترشيح المهام">
      <Segmented
        label="القسم"
        className="tk-scope"
        layout={layout === 'phone' ? 'scroll' : 'fill'}
        value={scope}
        onChange={(id) => choose({ scope: id as TaskScope })}
        options={TASK_SCOPES.map((s) => ({ id: s.id, label: `${s.label} ${counts[s.id]}` }))}
      />
      <div className="tk-tools">
        <Chips label="العرض">
          <Chip on={byGoal} onClick={() => choose({ group: !byGoal })}><Icon name="target" size="s" />تجميع بالهدف</Chip>
          {goalFilter && (
            <Chip on onClick={() => choose({ goal: null })} label={g ? `${g.title}، إزالة الترشيح` : 'بلا هدف فقط، إزالة الترشيح'}>
              {g ? <><Code>{g.outcome}</Code><span className="tk-chip-t">{g.title}</span></> : 'بلا هدف فقط'}
              <Icon name="x" size="xs" />
            </Chip>
          )}
        </Chips>
        {layout === 'phone' && newBtn}
      </div>
    </div>
  )

  const quick = <QuickAdd key={`${scope}|${goalFilter ?? ''}`} scope={scope} goalRef={g?.ref} offline={offline} />

  const sectionList = rows.length === 0 ? (
    <div className="tk-nothing">
      <p>{goalFilter ? `لا مهام ${g ? 'لهذا الهدف' : 'بلا هدف'} في «${SCOPE_LABEL[scope]}».` : SCOPE_EMPTY[scope]}</p>
      {goalFilter && <Button variant="quiet" onClick={() => choose({ goal: null })}>عرض كل المهام</Button>}
      {!goalFilter && scope === 'today' && counts.upcoming > 0 && <Button variant="quiet" onClick={() => choose({ scope: 'upcoming' })}>{`القادمة (${counts.upcoming})`}</Button>}
    </div>
  ) : (
    <div className="tk-sections">
      {byGoal && scope === 'today' && lateNow.length > 0 && (
        <div className="tk-bulk t-late">
          <span className="late-t"><span className="dot" aria-hidden="true" />{`${countWord(lateNow.length, 'مهمة')} ${lateNow.length === 2 ? 'متأخرتان عن موعدهما' : lateNow.length === 1 ? 'متأخرة عن موعدها' : 'متأخرة عن مواعيدها'}`}</span>
          <BulkMove n={lateNow.length} />
        </div>
      )}
      {sections.map((s) => (
        <section key={s.key} className={cx('tk-sec', s.late && 'late')} aria-labelledby={`tks-${s.key}`}>
          <GroupHeader level={2} id={`tks-${s.key}`} title={s.goalRef ? <><Code>{goalOf(s.goalRef)!.outcome}</Code> {s.title}</> : s.title}>
            {s.late && <Badge tone="late">{s.tasks.length}</Badge>}
            <span className="grow" />
            {!s.late && <span>{countWord(s.tasks.length, 'مهمة')}</span>}
            {s.late && scope === 'today' && !byGoal && lateNow.length > 0 && <BulkMove n={lateNow.length} />}
          </GroupHeader>
          <div className={two ? 'rows2' : 'rows'}>
            {s.tasks.map((t) => <TaskRow key={t.id} task={t} onOpen={openTask} onBeforeToggle={keep} showToToday={scope === 'today'} hideGoal={!!s.goalRef} />)}
          </div>
        </section>
      ))}
    </div>
  )

  const emptyState = {
    icon: 'tasks' as const,
    hue: 'foc' as const,
    title: 'لا مهام بعد',
    text: 'المهمة عمل يُنجَز مرة واحدة، وتُربط بهدف إن كانت خطوة نحوه. وما يتكرر يُضاف عادة.',
    action: layout === 'phone' ? newBtn : undefined,
  }
  const errorText = 'تعذّر تحديث المهام الآن. هذه آخر نسخة محفوظة، وما يُضاف أو يُؤشَّر يُرسل حين يعود الخادم.'
  const offlineText = 'الإضافة والتعديل والتأشير تُحفظ على هذا الجهاز بعلامة «بانتظار الإرسال»، وتُرسل عند عودة الاتصال.'

  const form = (
    <TaskFormLayer
      open={formOpen && pageState !== 'loading'}
      taskId={query.task}
      defaults={{ due: DUE_CHIPS.find((c) => c.id === DEFAULT_CHIP[scope])!.due, goalRef: g?.ref }}
      onClose={closeForm}
    />
  )
  const main = (
    <>
      {filters}
      {quick}
      {sectionList}
    </>
  )
  const side = (
    <>
      <SummaryCard tasks={tasks} />
      <GoalsFacet tasks={tasks} active={goalFilter} onPick={(ref) => choose({ goal: ref === goalFilter ? null : ref })} />
    </>
  )

  if (layout === 'desk') {
    return (
      <>
        {header}
        <StateFrame skeleton={<ListSkeleton desk />} empty={emptyState} errorText={errorText} offlineText={offlineText}>
          <div className="tk-dgrid">
            <Card className="tk-main">{main}</Card>
            <div className="tk-side">{side}</div>
          </div>
        </StateFrame>
        {form}
      </>
    )
  }
  if (layout === 'tablet') {
    return (
      <>
        {header}
        <StateFrame skeleton={<ListSkeleton desk />} empty={emptyState} errorText={errorText} offlineText={offlineText}>
          <Card className="tk-main">{main}</Card>
          <div className="tk-sidegrid">{side}</div>
        </StateFrame>
        {form}
      </>
    )
  }
  return (
    <>
      {header}
      <StateFrame skeleton={<ListSkeleton />} empty={emptyState} errorText={errorText} offlineText={offlineText} className="tk-col">
        {main}
        <SummaryCard tasks={tasks} />
      </StateFrame>
      {form}
    </>
  )
}

/** «نقل الكل إلى اليوم»: every overdue task to today, one toast with «تراجع». */
function BulkMove({ n }: { n: number }) {
  return (
    <Button variant="quiet" size="m" icon="cal" className="tk-bulkbtn" onClick={() => taskActions.moveOverdueToToday()} aria-label={`نقل الكل إلى اليوم: ${countWord(n, 'مهمة')}`}>
      نقل الكل إلى اليوم
    </Button>
  )
}

/** The inline quick add: a title, the date chips, Enter adds. The date starts from the scope
 *  (اليوم → today, القادمة → tomorrow, بلا موعد → none); the goal from ?goal=. */
function QuickAdd({ scope, goalRef, offline }: { scope: TaskScope; goalRef?: string; offline: boolean }) {
  const [title, setTitle] = useState('')
  const [chip, setChip] = useState(DEFAULT_CHIP[scope])
  const [err, setErr] = useState<string | undefined>()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const t = title.trim()
    if (!t) { setErr('العنوان فارغ: كلمة أو كلمتان تكفيان.'); return }
    const due = DUE_CHIPS.find((c) => c.id === chip)!.due
    taskActions.add({ title: t, due, goalRef, pending: offline || undefined }, { text: offline ? `حُفظت على هذا الجهاز: ${t}` : `أُضيفت مهمة إلى «${scopeWordOf(due)}»: ${t}` })
    setTitle('')
  }
  return (
    <form className="tk-quick" onSubmit={submit}>
      <div className="tk-quick-row">
        <TextField
          label="إضافة سريعة"
          placeholder="مهمة جديدة: عنوان قصير"
          value={title}
          maxLength={TASK_TITLE_MAX}
          autoComplete="off"
          enterKeyHint="done"
          error={err}
          onChange={(e) => { setTitle(e.target.value); if (err) setErr(undefined) }}
        />
        <Button variant="tonal" icon="plus" type="submit">إضافة</Button>
      </div>
      <Chips label="موعد المهمة المضافة">
        {DUE_CHIPS.map((c) => <Chip key={c.id} on={chip === c.id} onClick={() => setChip(c.id)} label={`${c.label}، موعد المهمة المضافة`}>{c.label}</Chip>)}
      </Chips>
    </form>
  )
}

/** «ملخص»: open, overdue, done in the last 7 days, and today's estimated time. */
function SummaryCard({ tasks }: { tasks: Task[] }) {
  const b = taskBuckets(tasks)
  const open = b.overdue.length + b.today.length + b.upcoming.length + b.nodate.length
  const week = tasks.filter((t) => t.done && t.doneAt && daysFromToday(t.doneAt) > -7).length
  const todayMin = [...b.overdue, ...b.today].reduce((a, t) => a + (t.estimateMin ?? 0), 0)
  return (
    <Card className="tk-sum">
      <CardHeader icon="tasks" hue="foc" title="ملخص" sub={withHijri(TODAY.dateShort)} level={2} />
      <Stats cols={3}>
        <StatNumber value={open} label="مفتوحة" hue="foc" animate={false} />
        <StatNumber value={b.overdue.length} label="متأخرة" hue="late" animate={false} />
        <StatNumber value={week} label={`أُنجزت في ${countWord(7, 'يوم')}`} hue="hab" animate={false} />
      </Stats>
      {todayMin > 0 && <p className="t-small">{`الوقت المقدّر لمهام اليوم والمتأخرة: ${estimateLong(todayMin)}`}</p>}
    </Card>
  )
}

/** «الأهداف»: the goals that have open tasks, with counts; a tap filters the list (?goal=). */
function GoalsFacet({ tasks, active, onPick }: { tasks: Task[]; active?: string; onPick: (ref: string) => void }) {
  const openT = tasks.filter((t) => !t.done)
  const by = new Map<string, number>()
  for (const t of openT) by.set(t.goalRef ?? 'free', (by.get(t.goalRef ?? 'free') ?? 0) + 1)
  const refs = [...by.keys()].filter((r) => r !== 'free').sort((a, b) => (by.get(b)! - by.get(a)!) || a.localeCompare(b))
  if (by.has('free')) refs.push('free')
  return (
    <Card className="tk-facet">
      <CardHeader icon="target" hue="foc" title="الأهداف" sub="المهام المفتوحة لكل هدف" level={2} />
      {refs.length === 0 ? <p className="t-label">لا مهام مفتوحة.</p> : (
        <ul className="tk-facets">
          {refs.map((ref) => {
            const g = goalOf(ref)
            const n = by.get(ref)!
            return (
              <li key={ref}>
                <button type="button" className="tk-facet-b" aria-pressed={active === ref} onClick={() => onPick(ref)} aria-label={`${g ? `${g.title}` : 'بلا هدف'}: ${countWord(n, 'مهمة')} ${n === 2 ? 'مفتوحتان' : 'مفتوحة'}`}>
                  <span className="tk-facet-t">{g ? <><Code>{g.outcome}</Code><span>{g.title}</span></> : <span>بلا هدف</span>}</span>
                  <span className="n tk-facet-n">{n}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

function ListSkeleton({ desk }: { desk?: boolean }) {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => <Skeleton key={i} h={68} shape="row" />)
  if (desk) {
    return (
      <div className="tk-dgrid">
        <div className="card tk-main">
          <Skeleton h={52} shape="pill" />
          <Skeleton h={52} shape="field" />
          <Skeleton w={160} h={18} />
          <div className="rows2">{rows(6)}</div>
        </div>
        <Skeleton card h={360} shape="card" />
      </div>
    )
  }
  return (
    <div className="tk-col">
      <Skeleton h={52} shape="pill" />
      <Skeleton w={220} h={44} shape="pill" />
      <Skeleton h={52} shape="field" />
      <Skeleton w={140} h={18} />
      {rows(5)}
    </div>
  )
}
