/* «الجدول»: the three tables of the plan (الأهداف الكبيرة، المحطات، الأهداف) with the columns chosen in
   «الأعمدة» (a choice is saved at once, so it needs the connection; the last column stays). The table
   scrolls sideways inside its own region, with the first column held in place: the page never
   scrolls sideways. At 390 each row is a card in the habit row's language (06-review م-3, ع24): the
   date tile for a milestone, the title (the whole card is its link), and every chosen column as a
   word and its value, so no column is hidden on the phone. */
import { GOALS, OUTCOMES } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { Badge, Chip, Chips, Disclosure, Icon, Segmented, Why, countWord, usePageState } from '@/ui'
import type { ReactNode } from 'react'
import { DateTile, OutcomeName, PendingTag, StatusWord } from './bits'
import { TABLE_COLUMNS, TABLE_LABELS, type TableId } from './mock-extra'
import { tasksOfGoal, useTasks } from '@/data/tasks'
import { allMilestones, cycleOf, dayLabel, domainOf, goalActions, goalOf, habitsOfGoal, habitsOfOutcome, isLate, outcomeOf, pendingOf, relative, useGoals } from './model'
import { nextStepOf, type GoalStep } from '@/data/links'
import { useDomains } from '@/data/domains'

type Cell = (key: string) => ReactNode

/** G2 «الخطوة التالية»: the step's title, then its kind and its day in words (overdue as a late badge). */
function NextCell({ step }: { step: GoalStep }) {
  const kind = step.kind === 'milestone' ? 'محطة' : 'مهمة'
  return (
    <span className="gl-nextc">
      <span className="gl-nextc-t">{step.title}</span>
      <span className="gl-nextc-s">
        {kind}
        {step.late ? <Badge tone="late">{relative(step.dueIso!)}</Badge> : <span>{step.dueIso ? `${dayLabel(step.dueIso)} · ${relative(step.dueIso)}` : 'بلا موعد'}</span>}
      </span>
    </span>
  )
}

export function TableView({ table, onTable }: { table: TableId; onTable: (t: TableId) => void }) {
  const layout = useLayout()
  const page = usePageState()
  const offline = page === 'offline'
  const cols = useGoals((s) => s.columns[table])
  const ms = useGoals((s) => s.milestones)
  const tasks = useTasks((s) => s.tasks)
  const goalStatus = useGoals((s) => s.goalStatus)
  const goalDeadline = useGoals((s) => s.goalDeadline)
  const edits = useGoals((s) => s.edits)
  const pend = pendingOf(edits)
  const milestones = allMilestones(ms)
  // «إظهار المجالات» off: the outcomes' «المجال» column is not offered
  const showDomains = useDomains((s) => s.show)
  const columns = TABLE_COLUMNS[table].filter((c) => showDomains || c.key !== 'domain')
  const shown = columns.filter((c) => cols.includes(c.key)).sort((a, b) => cols.indexOf(a.key) - cols.indexOf(b.key))

  let rows: { key: string; cell: Cell; date?: { iso: string; done: boolean } }[] = []
  if (table === 'outcomes') {
    rows = OUTCOMES.map((o) => {
      const mine = milestones.filter((m) => m.outcome === o.code)
      const next = mine.find((m) => !m.done)
      return {
        key: o.code,
        cell: (k) => ({
          title: <a href={hrefOf(`goals/${o.code}`)}><OutcomeName code={o.code} /></a>,
          domain: domainOf(o).title,
          pace: o.status === 'not-started' ? '–' : <span className="n">{o.pace}%</span>,
          status: <StatusWord status={o.status} />,
          goals: <span className="n">{GOALS.filter((g) => g.outcome === o.code).length}</span>,
          milestones: mine.length ? `${mine.filter((m) => m.done).length} من ${mine.length}` : '–',
          next: next ? `${next.title} · ${dayLabel(next.dueIso)}` : '–',
          habits: <span className="n">{habitsOfOutcome(o.code).length}</span>,
          deadline: dayLabel(o.deadline),
        } as Record<string, ReactNode>)[k],
      }
    })
  } else if (table === 'milestones') {
    rows = milestones.map((m) => ({
      key: m.id,
      date: { iso: m.dueIso, done: m.done },
      cell: (k) => ({
        title: <a href={hrefOf(`goals/${m.goal}`)} aria-label={`${m.title} · ${outcomeOf(m.outcome)?.title ?? ''}`}>{m.title}</a>,
        outcome: <OutcomeName code={m.outcome} short />,
        goal: goalOf(m.goal)?.title,
        due: dayLabel(m.dueIso),
        done: m.done ? 'منجزة' : 'مفتوحة',
        late: isLate(m) ? <Badge tone="late">{relative(m.dueIso)}</Badge> : '–',
        cycle: <span className="n">{cycleOf(m.dueIso)}</span>,
        evidence: m.evidence || '–',
        pending: pend.some((e) => e.target === m.id) ? <PendingTag compact /> : '–',
      } as Record<string, ReactNode>)[k],
    }))
  } else {
    rows = GOALS.map((g) => {
      const mine = milestones.filter((m) => m.goal === g.ref)
      const t = tasksOfGoal(g.ref, tasks)
      const step = nextStepOf(g.ref, ms, tasks)
      return {
        key: g.ref,
        cell: (k) => ({
          title: <a href={hrefOf(`goals/${g.ref}`)}>{g.title}</a>,
          outcome: <OutcomeName code={g.outcome} short />,
          measure: g.measure,
          status: goalStatus[g.ref],
          milestones: mine.length ? `${mine.filter((m) => m.done).length} من ${mine.length}` : '–',
          tasks: t.length ? `${t.filter((x) => x.done).length} من ${t.length}` : '–',
          habits: <span className="n">{habitsOfGoal(g).length}</span>,
          next: step ? <NextCell step={step} /> : '–',
          deadline: goalDeadline[g.ref],
          pending: pend.some((e) => e.goal === g.ref) ? <PendingTag compact /> : '–',
        } as Record<string, ReactNode>)[k],
      }
    })
  }

  const toggle = (key: string) => {
    const on = cols.includes(key)
    goalActions.setColumns(table, on ? cols.filter((c) => c !== key) : [...cols, key])
  }

  return (
    <div className="gl-table">
      <div className="gl-table-ctl">
        <Segmented
          label="الجدول"
          layout={layout === 'phone' ? 'fill' : 'fit'}
          value={table}
          onChange={(id) => onTable(id as TableId)}
          options={(Object.keys(TABLE_LABELS) as TableId[]).map((id) => ({ id, label: TABLE_LABELS[id] }))}
        />
        <Disclosure summary={`الأعمدة · ${shown.length} من ${columns.length}`} icon="down">
          <Chips label={`أعمدة ${TABLE_LABELS[table]}`}>
            {columns.map((c) => {
              const on = cols.includes(c.key)
              // the last VISIBLE column stays (a hidden «المجال» does not count: review m-3)
              const last = on && shown.length === 1
              return (
                <Chip key={c.key} on={on} disabled={offline || last} onClick={() => toggle(c.key)}>
                  {on && <Icon name="check" size="xs" />}{c.label}
                </Chip>
              )
            })}
          </Chips>
          {offline ? <Why>اختيار الأعمدة يُحفظ فوراً، فيحتاج اتصالاً.</Why> : <Why>يُحفظ الاختيار فوراً. العمود الأخير يبقى.</Why>}
        </Disclosure>
      </div>
      {layout === 'phone' ? (
        <ol className="gl-tcards" aria-label={`${TABLE_LABELS[table]}: ${countWord(rows.length, 'صف')}، صف في كل بطاقة`}>
          {rows.map((r) => (
            <li key={r.key} className="gl-tcard">
              {r.date && <DateTile iso={r.date.iso} done={r.date.done} />}
              <div className="grow">
                <div className="gl-tcard-t">{r.cell(shown[0].key)}</div>
                {shown.length > 1 && (
                  <dl className="gl-tcard-kv">
                    {shown.slice(1).map((c) => <div key={c.key}><dt>{c.label}</dt><dd>{r.cell(c.key)}</dd></div>)}
                  </dl>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : (
      <section className="gl-tscroll" tabIndex={0} aria-label={`جدول ${TABLE_LABELS[table]}، يُمرَّر أفقياً داخل إطاره`}>
        <table className="gl-tbl">
          <caption className="sr">{`جدول ${TABLE_LABELS[table]}: ${countWord(rows.length, 'صف')}`}</caption>
          <thead>
            <tr>{shown.map((c) => <th key={c.key} scope="col">{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>{shown.map((c, i) => (i === 0 ? <th key={c.key} scope="row">{r.cell(c.key)}</th> : <td key={c.key}>{r.cell(c.key)}</td>))}</tr>
            ))}
          </tbody>
        </table>
      </section>
      )}
    </div>
  )
}
