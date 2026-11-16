/* «الشجرة»: the twelve outcomes grouped by their four domains (ع24), each one a trend card of the
   board (code + name, the pace in one figure, its word, a small line from the oldest at the right to
   today at the left) that opens its goal detail, and that unfolds in place to its goals, its
   supporting habits and its milestones (the tree of the app: «كل مخرج يتوسّع»). Each goal says what is
   under it: its habit count beside its task count (features round, N4). An outcome without a domain is
   in a last group «بلا مجال»; with «إظهار المجالات» off the twelve are one list without domain heads
   (data/domains.ts, the owner's decision of 2026-11-16). */
import { useEffect } from 'react'
import { streakOf, useHabits } from '@/data/habits'
import { useStore } from '@/data/store'
import { OUTCOMES, PACE_HUE, type Outcome } from '@/data/mock'
import { useDomainGroups, useDomains } from '@/data/domains'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { Badge, Card, Disclosure, Icon, Tile, TrendCard } from '@/ui'
import { StatusWord } from './bits'
import { tasksOfGoal, useTasks } from '@/data/tasks'
import { allMilestones, dayLabel, goalsWord, outcomesWord, goalsOf, habitsOfGoal, habitsOfOutcome, isLate, relative, underWord, useGoals } from './model'

function OutcomeNode({ o }: { o: Outcome }) {
  const ms = useGoals((s) => s.milestones)
  const tasks = useTasks((s) => s.tasks)
  // the streak by the one rule (today counts once done): the same figure as the habit's page
  const hs = useHabits((s) => s)
  const today = useStore((s) => s.habitToday)
  const goals = goalsOf(o.code)
  const habits = habitsOfOutcome(o.code)
  const mine = allMilestones(ms).filter((m) => m.outcome === o.code)
  const done = mine.filter((m) => m.done).length
  const late = mine.filter(isLate).length
  const value = o.status === 'not-started' ? '–' : `${o.pace}%`
  const note = o.status === 'not-started' ? o.statusNote : undefined
  return (
    <Card pad="flush" className="gl-node">
      <TrendCard
        code={o.code}
        title={o.title}
        value={value}
        valueNote={note}
        status={o.status === 'behind' && o.statusNote ? o.statusNote : o.status === 'not-started' ? 'لم يبدأ' : statusOf(o)}
        hue={PACE_HUE[o.status]}
        spark={o.spark}
        to={`goals/${o.code}`}
      />
      <Disclosure
        summary={<span className="gl-node-sum">{`${goalsWord(goals.length)} · المحطات ${done} من ${mine.length}`}{late > 0 && <Badge tone="late">{`${late} متأخرة`}</Badge>}</span>}
      >
        <section className="gl-sub" aria-label={`أهداف ${o.title}`}>
          <h3>الأهداف</h3>
          {goals.map((g) => (
            <a key={g.ref} className="gl-subrow" href={hrefOf(`goals/${g.ref}`)}>
              <span className="grow">{g.title}<small>{g.measure}</small><small className="gl-subcount">{underWord(habitsOfGoal(g).length, tasksOfGoal(g.ref, tasks).length)}</small></span>
              <StatusWord status={g.status} />
            </a>
          ))}
        </section>
        <section className="gl-sub" aria-label={`عادات ${o.title}`}>
          <h3>العادات الداعمة</h3>
          {habits.length === 0 ? <p className="t-small">لا عادات مرتبطة بهذا المخرج.</p> : habits.map((h) => (
            <a key={h.code} className="gl-subrow" href={hrefOf(`habits/${h.code}`)}>
              <span className={`gl-hi t-${h.hue}`} aria-hidden="true"><Icon name={h.icon} size="xs" /></span>
              <span className="grow">{h.title}<small>{`القوة ${h.strength}% · السلسلة ${streakOf(h, hs, today[h.code])}`}</small></span>
            </a>
          ))}
        </section>
        <section className="gl-sub" aria-label={`محطات ${o.title}`}>
          <h3>المحطات</h3>
          {mine.length === 0 ? <p className="t-small">لا محطات لهذا المخرج.</p> : mine.slice(0, 4).map((m) => (
            <a key={m.id} className="gl-subrow" href={hrefOf(`goals/${m.goal}`)}>
              <span className="grow">{m.title}<small>{dayLabel(m.dueIso)}</small></span>
              {isLate(m) ? <Badge tone="late">{relative(m.dueIso)}</Badge> : <span className="t-small">{m.done ? 'منجزة' : 'مفتوحة'}</span>}
            </a>
          ))}
          {mine.length > 4 && <a className="btn quiet" href={hrefOf(`goals/${o.code}`)}>{`كل المحطات (${mine.length})`}</a>}
        </section>
      </Disclosure>
    </Card>
  )
}

function statusOf(o: Outcome) {
  return o.status === 'on' ? 'على الوتيرة' : o.status === 'ahead' ? 'متقدّم' : o.status === 'behind' ? 'متأخر' : 'منجز'
}

export function TreeView({ domain }: { domain?: string }) {
  const layout = useLayout()
  const show = useDomains((s) => s.show)
  const groups = useDomainGroups()
  useEffect(() => {
    if (!domain || !show) return
    document.getElementById(`gl-dom-${domain}`)?.scrollIntoView({ block: 'start' })
  }, [domain, show])
  if (!show) {
    // «إظهار المجالات» off: the outcomes in their own order, one list, no domain heads
    const behind = OUTCOMES.filter((o) => o.status === 'behind').length
    return (
      <div className={layout === 'phone' ? 'gl-tree one' : 'gl-tree'}>
        <section className="gl-domain gl-flat" aria-labelledby="gl-dh-all">
          <div className="gl-dhead">
            <div className="grow">
              <h2 id="gl-dh-all">المخرجات</h2>
              <span className="t-small">{outcomesWord(OUTCOMES.length)}{behind ? ` · ${behind} متأخر` : ' · على الوتيرة'}</span>
            </div>
          </div>
          {OUTCOMES.map((o) => <OutcomeNode key={o.code} o={o} />)}
        </section>
      </div>
    )
  }
  return (
    <div className={layout === 'phone' ? 'gl-tree one' : 'gl-tree'}>
      {groups.map((d) => {
        const os = d.outcomes
        const behind = os.filter((o) => o.status === 'behind').length
        return (
          <section key={d.key} id={`gl-dom-${d.key}`} className="gl-domain" aria-labelledby={`gl-dh-${d.key}`}>
            <div className="gl-dhead">
              <Tile icon={d.icon} hue={d.hue} />
              <div className="grow">
                <h2 id={`gl-dh-${d.key}`}>{d.title}</h2>
                <span className="t-small">{outcomesWord(os.length)}{behind ? ` · ${behind} متأخر` : ' · على الوتيرة'}</span>
              </div>
            </div>
            {os.map((o) => <OutcomeNode key={o.code} o={o} />)}
          </section>
        )
      })}
    </div>
  )
}
