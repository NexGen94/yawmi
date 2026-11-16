/* «التعديلات المعلّقة»: edits made here that Notion has not taken yet (02-ia §2.6: a drawer on
   768/1440, a sheet on 390). Each says what changed, from what to what, and when; «إلغاء التعديل»
   says what it cancels (ع22), and puts the value back. Nothing is deleted. */
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { BottomSheet, Button, Drawer, Icon, Why, usePageState } from '@/ui'
import { NotionName } from './bits'
import { goalActions, goalOf, outcomeOf, pendingOf, useGoals } from './model'

export function PendingLayer({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const layout = useLayout()
  const edits = useGoals((s) => s.edits)
  const ms = useGoals((s) => s.milestones)
  const offline = usePageState() === 'offline'
  const list = pendingOf(edits)
  const body = (
    <div className="gl-pl">
      <p className="t-label">تعديلات أُجريت هنا وتنتظر تطبيقها على <NotionName />. تبقى معروضة بقيمتها الجديدة حتى يأخذها.</p>
      {list.length === 0 ? (
        <div className="state-msg"><span className="tile t-hab"><Icon name="check" /></span><h3>لا تعديلات معلّقة</h3><p>كل ما عُدّل هنا طُبّق على <NotionName />.</p></div>
      ) : (
        <ul className="gl-pl-list">
          {list.map((e) => {
            const g = goalOf(e.goal)
            const what = ms[e.target]?.title ?? g?.title ?? outcomeOf(e.goal)?.title ?? ''
            return (
              <li key={e.id} className="gl-pl-row">
                <a className="gl-pl-t" href={hrefOf(`goals/${e.goal}`)} onClick={() => onOpenChange(false)}>{what}</a>
                <p><b>{e.field}</b>{`: من «${e.before}» إلى «${e.after}»`}</p>
                <p className="t-small">{e.at}</p>
                <Button variant="quiet" size="m" icon="undo" disabled={offline} onClick={() => goalActions.cancel(e.id)} aria-label={`إلغاء التعديل: ${what} · ${e.field}`}>إلغاء التعديل</Button>
              </li>
            )
          })}
        </ul>
      )}
      {offline && list.length > 0 && <Why>الإلغاء يحتاج اتصالاً.</Why>}
    </div>
  )
  const title = `التعديلات المعلّقة${list.length ? ` (${list.length})` : ''}`
  return layout === 'phone'
    ? <BottomSheet open={open} onOpenChange={onOpenChange} title={title}>{body}</BottomSheet>
    : <Drawer open={open} onOpenChange={onOpenChange} title={title}>{body}</Drawer>
}
