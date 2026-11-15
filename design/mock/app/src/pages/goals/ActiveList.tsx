/* «الجارية»: the goals worked on now (activeGoals(), data/links.ts R6), in the board's goal language
   (the trend cards and the ring trio): a small ring with the %, the goal title, the status word with
   its dot, and the next step in words. One row for both places that list them:
   - the home card «أهدافي الجارية» (pages/home/ActiveGoals.tsx: the first 3 or 4);
   - the goals page's filter «الجارية (n)» (`goals?active=1`, the home card's «عرض الكل (n)»): all n,
     so the count the link says is the count the page shows. */
import { GOALS, PACE_HUE, PACE_WORD, TODAY } from '@/data/mock'
import { useActiveGoals, type ActiveGoal } from '@/data/links'
import { hrefOf } from '@/router/router'
import { Button, Card, CardHeader, Dot, Icon, Ring } from '@/ui'
import { dayLabel, daysWord, daysBetween, useGoals } from './model'

/** The active goals, live: the goals store's status words and milestones are passed in, so a goal
 *  stopped or a milestone done on the goals page changes the list at once. */
export function useActiveList(): ActiveGoal[] {
  const statusWords = useGoals((s) => s.goalStatus)
  const milestones = useGoals((s) => s.milestones)
  return useActiveGoals({ statusWords, milestones })
}

/** «التالي: الوحدة الرابعة، 29 نوفمبر» · «محطة متأخرة يومين: …» · «عادات اليوم: 1 من 2». The late
 *  word agrees with the step's own noun (محطة، مهمة: feminine), never with its title. */
function nextWords(a: ActiveGoal): string {
  const n = a.next
  if (n?.dueIso && n.late) return `${n.kind === 'milestone' ? 'محطة' : 'مهمة'} متأخرة ${daysWord(-daysBetween(TODAY.iso, n.dueIso))}: ${n.title}`
  if (n?.dueIso) return `التالي: ${n.title}، ${dayLabel(n.dueIso)}`
  if (n) return `التالي: ${n.title}`
  if (a.habits.due) return `عادات اليوم: ${a.habits.done} من ${a.habits.due}`
  return 'لا خطوة قادمة بعد'
}

export function ActiveGoalRow({ a }: { a: ActiveGoal }) {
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

/** The goals page with `?active=1`: every active goal, the same rows as home, and the way back. */
export function ActiveView({ onClear }: { onClear: () => void }) {
  const list = useActiveList()
  const pinned = list.filter((a) => a.pinned).length
  return (
    <Card as="section" className="ag-card" aria-labelledby="ag-view-h">
      <CardHeader
        id="ag-view-h"
        icon="target"
        hue="foc"
        title="الأهداف الجارية"
        sub={`${list.length} من ${GOALS.length} · المثبّتة أولاً${pinned ? ` (${pinned})` : ''}، ثم الأقرب موعداً`}
        level={2}
        end={<Button variant="quiet" size="m" icon="x" onClick={onClear}>كل الأهداف</Button>}
      />
      {list.length === 0
        ? <p className="t-label">لا أهداف جارية بعد. تظهر هنا الأهداف التي فيها عادات أو خطوات قريبة.</p>
        : <div className="ag-list">{list.map((a) => <ActiveGoalRow key={a.goal.ref} a={a} />)}</div>}
    </Card>
  )
}
