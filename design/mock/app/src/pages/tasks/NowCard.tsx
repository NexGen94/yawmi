/* «مهمة واحدة الآن» (glass sample; the «one thing» of focus planners). Out of a long list, ONE task is
   named, with the reason in words, and two actions: «تم الإنجاز» and «اقتراح آخر» (the next one in the same
   order, round again after the last). «إخفاء القائمة» turns the rest of the page down to this card.
   The order: the first tier that has tasks (due today or overdue · then the coming ones · then the ones
   with no date), and inside it the priority first, then the earlier day, then the shorter estimate.
   Nothing here scolds: a late task is named by its day, never by what was missed. */
import { useState } from 'react'
import { TODAY, type Task } from '@/data/mock'
import { taskActions } from '@/data/tasks'
import { Button, Card, CardHeader, Chip, Code, Icon } from '@/ui'
import { PRIORITY_RANK, PRIORITY_WORD, usePriorities, type Priority } from './tk-extra'
import { dueWord, estimateLong, goalOf } from './tk-format'

/** The candidates in the order they are offered. Exported for the page's tests of the order. */
export function nowCandidates(tasks: Task[], pri: Record<string, Priority>): { list: Task[]; tier: 'now' | 'coming' | 'free' } {
  const open = tasks.filter((t) => !t.done)
  const due = (t: Task) => t.due ?? '9'
  const order = (a: Task, b: Task) =>
    PRIORITY_RANK(pri[a.id]) - PRIORITY_RANK(pri[b.id]) ||
    due(a).localeCompare(due(b)) ||
    (a.estimateMin ?? 9999) - (b.estimateMin ?? 9999) ||
    a.createdIso.localeCompare(b.createdIso) ||
    a.id.localeCompare(b.id)
  const now = open.filter((t) => t.due && t.due <= TODAY.iso)
  if (now.length) return { list: now.sort(order), tier: 'now' }
  const coming = open.filter((t) => t.due && t.due > TODAY.iso)
  if (coming.length) return { list: coming.sort(order), tier: 'coming' }
  return { list: open.sort(order), tier: 'free' }
}

/** Why this one, in a few plain words (no more than three). */
function whyWords(t: Task, p: Priority | undefined, tier: 'now' | 'coming' | 'free'): string {
  const parts: string[] = []
  if (p === 'high') parts.push('أولويتها عالية')
  else if (p === 'mid') parts.push('أولويتها متوسطة')
  if (tier === 'now') parts.push(t.due && t.due < TODAY.iso ? dueWord(t) : 'موعدها اليوم')
  else if (tier === 'coming') parts.push(`أقرب موعد قادم: ${dueWord(t)}`)
  else parts.push('لا مهام بموعد، وهذه أولاها')
  if (t.estimateMin) parts.push(`تقديرها ${estimateLong(t.estimateMin)}`)
  return parts.slice(0, 3).join('، ')
}

export function NowCard({ tasks, hidden, onHide, onBeforeToggle, onOpen }: {
  tasks: Task[]
  /** the rest of the page is hidden (the card alone) */
  hidden: boolean
  onHide: (v: boolean) => void
  onBeforeToggle?: (t: Task) => void
  onOpen?: (id: string) => void
}) {
  const pri = usePriorities()
  const [skips, setSkips] = useState(0)
  const { list, tier } = nowCandidates(tasks, pri)
  if (!list.length) return null
  const t = list[skips % list.length]
  const p = pri[t.id]
  const g = goalOf(t.goalRef)
  const more = list.length > 1
  const done = () => {
    onBeforeToggle?.(t)
    taskActions.toggle(t.id)
  }
  return (
    <Card hue="foc" className="tk-now" aria-labelledby="tk-now-h">
      <CardHeader id="tk-now-h" icon="bolt" hue="foc" title="مهمة واحدة الآن" sub={more ? `${skips % list.length + 1} من ${list.length} بحسب الأولوية والموعد` : 'المهمة المفتوحة الوحيدة'} level={2} />
      <div className="tk-now-body" aria-live="polite" aria-atomic="true">
        {onOpen ? (
          <button type="button" className="tk-now-t" aria-haspopup="dialog" onClick={() => onOpen(t.id)}>{t.title}</button>
        ) : (
          <p className="tk-now-t">{t.title}</p>
        )}
        <p className="tk-now-meta">
          <span>{dueWord(t)}</span>
          {t.estimateMin ? <span><Icon name="clock" size="xs" />{estimateLong(t.estimateMin)}</span> : null}
          {p ? <span className="tk-pri" data-p={p}><Icon name="flag" size="xs" />{PRIORITY_WORD[p]}</span> : null}
          {g ? <span className="tk-now-goal"><Code>{g.outcome}</Code><span>{g.title}</span></span> : null}
        </p>
        <p className="t-small tk-now-why">{`لماذا هذه: ${whyWords(t, p, tier)}.`}</p>
      </div>
      <div className="tk-now-acts">
        <Button variant="tonal" icon="check" onClick={done} aria-label={`تم الإنجاز: ${t.title}`}>تم الإنجاز</Button>
        {more && <Button variant="quiet" icon="refresh" onClick={() => setSkips((n) => n + 1)}>اقتراح آخر</Button>}
        <span className="grow" />
        <Chip on={hidden} onClick={() => onHide(!hidden)} label={hidden ? 'إظهار القائمة' : 'إخفاء القائمة'}>
          <Icon name="list" size="s" />{hidden ? 'إظهار القائمة' : 'إخفاء القائمة'}
        </Chip>
      </div>
    </Card>
  )
}
