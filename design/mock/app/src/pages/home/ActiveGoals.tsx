/* «أهدافي الجارية» (N1, research habits-tasks-goals §3.4 (a)): the goals worked on now, from
   activeGoals() (data/links.ts: pinned first in pin order, then the nearest next step, then behind pace,
   then more habits left today). 3 rows at 390 and 768, 4 at 1440, then «عرض الكل (n)» → the goals
   page's «الجارية (n)» filter (`goals?active=1`), which lists the same n. The row is the goals group's
   ActiveGoalRow (one row for both places). Pinned goals past the visible rows are said in the header
   («+2 مثبّتة»). The pin is set on the goal detail («تثبيت في الرئيسية»). No button inside the list,
   so the page's one primary action is untouched. */
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { Button, Card, CardHeader } from '@/ui'
import { ActiveGoalRow, useActiveList } from '../goals/ActiveList'

export function ActiveGoalsCard({ max }: { max: 3 | 4 }) {
  const { pageState } = useMock()
  const layout = useLayout()
  const all = useActiveList()
  const list = pageState === 'empty' ? [] : all
  const rows = list.slice(0, max)
  const n = list.length
  const morePinned = list.slice(max).filter((a) => a.pinned).length
  const pinCue = morePinned ? `+${morePinned} ${morePinned === 1 ? 'مثبّت' : 'مثبّتة'}` : ''
  // at 768 the card is a column of the side grid: no «3 من 15» (which «عرض الكل (15)» already says);
  // only the pin cue stays
  const sub = !n ? undefined : layout === 'tablet' ? (pinCue || undefined) : [`${rows.length} من ${n}`, pinCue].filter(Boolean).join(' · ')
  return (
    <Card as="section" className="ag-card" aria-label={n ? `أهدافي الجارية: ${rows.length} من ${n}${pinCue ? `، ${pinCue} خارج القائمة` : ''}` : 'أهدافي الجارية'}>
      <CardHeader
        // at 768 the column is ~300px: without the tile the title stays on one line beside «عرض الكل (n)»
        icon={layout === 'tablet' ? undefined : 'target'}
        hue="foc"
        title="أهدافي الجارية"
        sub={sub}
        level={2}
        end={n > 0 ? <Button variant="quiet" size="m" to="goals?active=1" aria-label={`عرض الكل (${n}) في صفحة الأهداف`}>{`عرض الكل (${n})`}</Button> : undefined}
      />
      {n === 0 ? (
        <div className="ag-empty">
          <p className="t-label">لا أهداف جارية بعد. تظهر هنا الأهداف التي فيها عادات أو خطوات قريبة.</p>
          <Button variant="quiet" icon="target" to="goals">الأهداف</Button>
        </div>
      ) : (
        <div className="ag-list">{rows.map((a) => <ActiveGoalRow key={a.goal.ref} a={a} />)}</div>
      )}
    </Card>
  )
}
