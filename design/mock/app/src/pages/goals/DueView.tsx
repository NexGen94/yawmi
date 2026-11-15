/* «الأقرب استحقاقاً» (and «المتأخر وغير المنجز» from the home page's «عرض الكل»): the late items
   first, the most late first, each with what can be done about it (ع23): open its goal, mark the
   milestone done, move its date; a late habit is ticked in place. Then the coming milestones by
   date, the nearest 12. The date sits beside the title as the board's date square (ع24).
   (Task 7) The overdue tasks are listed too (after the milestones, before the habits, the home late
   list's order), each as the tasks group's TaskRow with «لليوم», so home's «عرض الكل» is no dead end. */
import { useState } from 'react'
import { LATE_ITEMS, TODAY } from '@/data/mock'
import { findHabit } from '@/data/habits'
import { overdueTasks, useAllTasks } from '@/data/tasks'
import { actions, useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { hrefOf, navigate } from '@/router/router'
import { Badge, BottomSheet, Button, Card, CardHeader, Dialog, GroupHeader, Icon, TextField, Why, countWord, usePageState } from '@/ui'
import { TaskRow } from '../tasks'
import { DateTile, NotionName, OutcomeName, PendingTag } from './bits'
import { allMilestones, daysBetween, dayLabel, goalActions, goalOf, isLate, pendingOf, relative, useGoals, type MilestoneRow } from './model'

const SHOWN = 12

export function MoveDateLayer({ m, onClose }: { m: MilestoneRow | null; onClose: () => void }) {
  const layout = useLayout()
  const [v, setV] = useState('')
  const [err, setErr] = useState('')
  const open = !!m
  const save = () => {
    if (!m) return
    if (!v) { setErr('اختيار تاريخ مطلوب.'); return }
    if (v < TODAY.iso || v > '2031-12-31') { setErr('الموعد بين اليوم و31 ديسمبر 2031.'); return }
    goalActions.edit(m.goal, m.id, 'due', v, m.title)
    onClose()
  }
  const body = m && (
    <div className="gl-form">
      <p className="t-label">{`الموعد الحالي: ${dayLabel(m.dueIso)} · ${relative(m.dueIso)}`}</p>
      <TextField label="الموعد الجديد" type="date" min={TODAY.iso} max="2031-12-31" value={v} error={err || undefined} onChange={(e) => { setV(e.target.value); setErr('') }} />
      <Why>يُعرض الموعد الجديد فوراً بعلامة «معلّق» حتى يأخذه <NotionName />.</Why>
    </div>
  )
  const footer = <div className="gl-acts"><Button variant="primary" icon="check" onClick={save}>حفظ الموعد</Button><Button variant="quiet" onClick={onClose}>إلغاء</Button></div>
  const onOpenChange = (o: boolean) => { if (!o) { onClose(); setV(''); setErr('') } }
  return layout === 'phone'
    ? <BottomSheet open={open} onOpenChange={onOpenChange} title="نقل الموعد" description={m?.title} footer={footer}>{body}</BottomSheet>
    : <Dialog open={open} onOpenChange={onOpenChange} title="نقل الموعد" description={m?.title} footer={footer}>{body}</Dialog>
}

function MilestoneItem({ m, late, onMove }: { m: MilestoneRow; late?: boolean; onMove: (m: MilestoneRow) => void }) {
  const offline = usePageState() === 'offline'
  const edits = useGoals((s) => s.edits)
  const pending = pendingOf(edits).some((e) => e.target === m.id)
  const g = goalOf(m.goal)
  return (
    <li className={late ? 'gl-due t-late' : 'gl-due'}>
      <DateTile iso={m.dueIso} done={m.done} />
      <div className="grow gl-due-main">
        {/* the code in the name tells two «الوحدة الرابعة» of two goals apart (C16) */}
        <a className="gl-due-t" href={hrefOf(`goals/${m.goal}`)} aria-label={m.outcome ? `${m.title} · ${m.outcome}` : undefined}>{m.title}</a>
        <span className="gl-due-s"><OutcomeName code={m.outcome} short />{g && <span>{g.title}</span>}</span>
        <span className="gl-due-s">
          {late ? <Badge tone="late">{relative(m.dueIso)}</Badge> : <span>{m.done ? 'منجزة' : relative(m.dueIso)}</span>}
          {pending && <PendingTag compact />}
        </span>
      </div>
      {late && (
        <div className="gl-due-acts">
          <button type="button" className="hact" disabled={offline} onClick={() => goalActions.edit(m.goal, m.id, 'done', true, m.title)} aria-label={`إنجاز: ${m.title}`}><Icon name="check" size="s" /><span>إنجاز</span></button>
          <button type="button" className="hact" disabled={offline} onClick={() => onMove(m)} aria-label={`نقل الموعد: ${m.title}`}><Icon name="cal" size="s" /><span>نقل الموعد</span></button>
        </div>
      )}
    </li>
  )
}

export function DueView() {
  const ms = useGoals((s) => s.milestones)
  const today = useStore((s) => s.habitToday)
  const offline = usePageState() === 'offline'
  const [moving, setMoving] = useState<MilestoneRow | null>(null)
  const all = allMilestones(ms)
  const late = all.filter(isLate).sort((a, b) => a.dueIso.localeCompare(b.dueIso))
  const upcoming = all.filter((m) => !m.done && daysBetween(TODAY.iso, m.dueIso) >= 0)
  const shown = upcoming.slice(0, SHOWN)
  const lateHabits = LATE_ITEMS.filter((i) => i.kind === 'habit' && i.habit && findHabit(i.habit))
  const lateTasks = overdueTasks(useAllTasks())
  const lateCount = late.length + lateTasks.length + lateHabits.length

  return (
    <div className="gl-duev">
      <Card hue="late">
        <CardHeader icon="clock" hue="late" title="المتأخر وغير المنجز" sub="الأكثر تأخراً أولاً" level={2} end={<Badge tone="late">{lateCount}</Badge>} />
        {lateCount === 0 ? (
          <p className="t-label">لا متأخر الآن.</p>
        ) : (
          <ol className="gl-due-list">
            {late.map((m) => <MilestoneItem key={m.id} m={m} late onMove={setMoving} />)}
            {lateTasks.map((t) => (
              <li key={t.id} className="gl-due-task"><TaskRow task={t} showToToday onOpen={(id) => navigate(`tasks?task=${id}`)} /></li>
            ))}
            {lateHabits.map((it) => {
              const h = findHabit(it.habit!)!
              const done = ['done', 'pending'].includes(today[h.code]?.state)
              return (
                <li key={it.id} className="gl-due t-late">
                  <span className="gl-date t-late" aria-hidden="true"><Icon name={h.icon} /></span>
                  <div className="grow gl-due-main">
                    <a className="gl-due-t" href={hrefOf(`habits/${h.code}`)}>{h.title}</a>
                    <span className="gl-due-s">{it.outcome && <OutcomeName code={it.outcome} short />}<span>عادة</span></span>
                    <span className="gl-due-s"><Badge tone="late">{it.note}</Badge></span>
                  </div>
                  <div className="gl-due-acts">
                    <button type="button" className="hact" aria-pressed={done} onClick={() => (done ? actions.untickHabit(h.code) : actions.tickHabit(h.code))} aria-label={`${done ? 'إلغاء تأشير' : 'تأشير'}: ${h.title}`}>
                      <Icon name={done ? 'undo' : 'check'} size="s" /><span>{done ? 'سُجّلت' : 'تأشير'}</span>
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
        {offline && late.length > 0 && <Why>«إنجاز» و«نقل الموعد» يحتاجان اتصالاً. تأشير العادة يُحفظ على هذا الجهاز.</Why>}
      </Card>
      <section aria-labelledby="gl-next-h" className="gl-next">
        <GroupHeader title="القادمة" id="gl-next-h" level={2}><span className="grow" /><span>{upcoming.length === 1 ? 'محطة واحدة مفتوحة' : upcoming.length === 2 ? 'محطتان مفتوحتان' : `${countWord(upcoming.length, 'محطة')} مفتوحة`}</span></GroupHeader>
        {shown.length === 0 ? <p className="t-label">لا شيء مستحق.</p> : (
          <ol className="gl-due-list cards">
            {shown.map((m) => <MilestoneItem key={m.id} m={m} onMove={setMoving} />)}
          </ol>
        )}
        {upcoming.length > shown.length && <p className="t-small">{`تُعرض أقرب ${countWord(shown.length, 'محطة', 'acc')} من ${upcoming.length}. البقية في «الخط الزمني» و«الجدول».`}</p>}
      </section>
      <MoveDateLayer m={moving} onClose={() => setMoving(null)} />
    </div>
  )
}
