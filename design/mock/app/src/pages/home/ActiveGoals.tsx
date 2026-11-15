/* «أهدافي الجارية» (N1, research habits-tasks-goals §3.4 (a)): the goals worked on now, from
   activeGoals() (data/links.ts: pinned first in pin order, then the nearest next step, then behind pace,
   then more habits left today). 3 rows at 390 and 768, 4 at 1440, then «عرض الكل (n)».
   Each row is the board's goal language (the trend cards and the ring trio): a small ring with the %,
   the goal title, the status word with its dot, and the next step in words. The whole row opens the
   goal; the pin is set on the goal detail («أعمل عليه الآن»). No button inside, so the page's one
   primary action is untouched. */
import { PACE_HUE, PACE_WORD } from '@/data/mock'
import { useActiveGoals, type ActiveGoal } from '@/data/links'
import { useMock } from '@/mock/state'
import { hrefOf } from '@/router/router'
import { Button, Card, CardHeader, Dot, Icon, Ring } from '@/ui'
import { dayLabel, relative, useGoals } from '../goals/model'

/** «التالي: الوحدة الرابعة، 29 نوفمبر» · «اختبار تحديد المستوى، متأخرة يوماً واحداً» · «عادات اليوم: 1 من 2» */
export function nextWords(a: ActiveGoal): string {
  const n = a.next
  if (n?.dueIso && n.late) return `${n.title}، ${relative(n.dueIso)}`
  if (n?.dueIso) return `التالي: ${n.title}، ${dayLabel(n.dueIso)}`
  if (n) return `التالي: ${n.title}`
  if (a.habits.due) return `عادات اليوم: ${a.habits.done} من ${a.habits.due}`
  return 'لا خطوة قادمة بعد'
}

function GoalRow({ a }: { a: ActiveGoal }) {
  const hue = PACE_HUE[a.status] === 'ink' ? 'foc' : PACE_HUE[a.status]
  const word = PACE_WORD[a.status]
  const next = nextWords(a)
  const late = !!a.next?.late
  return (
    <a
      className="ag-row"
      href={hrefOf(`goals/${a.goal.ref}`)}
      aria-label={`${a.goal.title}${a.pinned ? '، مثبّت' : ''}: ${a.pct}%، ${word}، ${next}`}
    >
      <span className="ag-ring" aria-hidden="true"><Ring value={a.pct} hue={hue} size={48}><span className="n">{`${a.pct}%`}</span></Ring></span>
      <span className="ag-text" aria-hidden="true">
        <span className="ag-title">{a.pinned && <Icon name="pin" size="xs" className="ag-pin" />}{a.goal.title}</span>
        <span className="ag-sub" title={next}>
          <span className="ag-st"><Dot hue={hue} />{word}</span><span className="ag-sep">·</span>
          <span className={late ? 'ag-next late-t' : 'ag-next'}>{next}</span>
        </span>
      </span>
      <Icon name="chev" size="s" className="ag-chev" aria-hidden="true" />
    </a>
  )
}

export function ActiveGoalsCard({ max }: { max: 3 | 4 }) {
  const { pageState } = useMock()
  // the goals page's live status words and milestones, so a goal stopped or a milestone done there
  // leaves the card at once (both are stable store fields: the memo holds)
  const statusWords = useGoals((s) => s.goalStatus)
  const milestones = useGoals((s) => s.milestones)
  const all = useActiveGoals({ statusWords, milestones })
  const list = pageState === 'empty' ? [] : all
  const rows = list.slice(0, max)
  const n = list.length
  return (
    <Card as="section" className="ag-card" aria-label={n ? `أهدافي الجارية: ${rows.length} من ${n}` : 'أهدافي الجارية'}>
      <CardHeader
        icon="target"
        hue="foc"
        title="أهدافي الجارية"
        sub={n ? `${rows.length} من ${n}` : undefined}
        level={2}
        end={n > 0 ? <Button variant="quiet" size="m" to="goals" aria-label={`عرض الكل (${n}) في صفحة الأهداف`}>{`عرض الكل (${n})`}</Button> : undefined}
      />
      {n === 0 ? (
        <div className="ag-empty">
          <p className="t-label">لا أهداف جارية بعد. تظهر هنا الأهداف التي فيها عادات أو خطوات قريبة.</p>
          <Button variant="quiet" icon="target" to="goals">الأهداف</Button>
        </div>
      ) : (
        <div className="ag-list">{rows.map((a) => <GoalRow key={a.goal.ref} a={a} />)}</div>
      )}
    </Card>
  )
}
