/* «الخطة» (Task 5, N2; it absorbs «المرسى والتذكيرات»): the habit's plan in one place, in the brief's
   order: the target as a sentence, the schedule, the cue («بعد…»), the reminders, the linked goal with
   «تغيير» and «فكّ الربط», and the start and end. The goal link is the shared link store
   (src/data/links.ts), so a change here shows on the goal page at once (R8: one goal per habit).
   Changing the goal needs a connection; a habit from the plan keeps its goal locked like the editor's
   other locks; an archived habit is not linked. */
import { useEffect, useRef, useState } from 'react'
import { GOALS, OUTCOMES, TODAY, type Habit } from '@/data/mock'
import { habitActions } from '@/data/habits'
import { linkActions, useGoalOfHabit, useLinks, outcomeOfHabit } from '@/data/links'
import { actions } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { BottomSheet, Button, Card, CardHeader, Code, Dialog, Icon, TextField, Why } from '@/ui'
import { extraOf } from './hb-store'
import { dayLong, daysBetween, daysWord, everyWord, groupTitle, outcomeTitle, reminderLine } from './hb-format'
import { targetSentence } from './detail-model'
import { LOG_LOCKED_OFFLINE } from './detail-log'

/** «كل يوم»، «كل يومين»، «3 مرات في الأسبوع»، and the weekdays when the habit names them. */
function scheduleLine(h: Habit): string {
  const x = extraOf(h.code)
  if (x.everyN) return everyWord(x.everyN)
  if (x.weekdays?.length) return daysWord(x.weekdays)
  return h.schedule
}

export function PlanCard({ h, offline, onAddReminder, onChangeGoal }: { h: Habit; offline: boolean; onAddReminder: () => void; onChangeGoal: () => void }) {
  const x = extraOf(h.code)
  const goal = useGoalOfHabit(h.code)
  const links = useLinks((s) => s)
  const outcome = goal ? goal.outcome : outcomeOfHabit(h.code, links)
  const ended = x.endIso && (daysBetween(x.endIso, TODAY.iso) ?? -1) > 0
  const lock = h.archived ? 'مؤرشفة · لا تُربط بهدف.' : x.system ? 'عادة من الخطة: هدفها يُغيَّر في الخطة.' : offline ? LOG_LOCKED_OFFLINE : undefined
  return (
    <Card aria-labelledby="hb-plan-h" className="hb-plan">
      <CardHeader icon="target" hue="foc" title="الخطة" level={2} id="hb-plan-h" />
      <dl className="hb-plan-rows">
        <div><dt>الهدف</dt><dd><b>{targetSentence(h)}</b></dd></div>
        <div><dt>الجدول</dt><dd>{scheduleLine(h)}</dd></div>
        <div><dt>الإشارة</dt><dd><CueRow h={h} /></dd></div>
        <div>
          <dt>التذكيرات</dt>
          <dd>
            {x.reminders.length === 0 ? <span className="t-label">لا تذكيرات.</span> : (
              <ul className="hb-remlist">
                {x.reminders.map((r) => <li key={`${r.time}-${r.days.join()}`}><Icon name="bell" size="xs" /><span>{reminderLine(r)}</span></li>)}
              </ul>
            )}
            {!h.archived && x.reminders.length < 3 && <Button variant="quiet" icon="plus" onClick={onAddReminder}>إضافة تذكير</Button>}
          </dd>
        </div>
        <div>
          <dt>الهدف المرتبط</dt>
          <dd className="hb-plan-goal">
            {goal ? (
              <a className="hb-goal-link" href={hrefOf(`goals/${goal.ref}`)}>
                <Code>{goal.outcome}</Code><span>{goal.title}</span><Icon name="chev" size="xs" />
              </a>
            ) : (
              <span className="t-label">
                {outcome ? <><Code>{outcome}</Code> {outcomeTitle(outcome)} · </> : null}غير مرتبطة بهدف
              </span>
            )}
            <span className="hb-plan-acts">
              {goal ? (
                <>
                  <Button variant="quiet" icon="link" onClick={onChangeGoal} disabled={!!lock}>تغيير</Button>
                  <Button variant="quiet" icon="unlink" onClick={() => linkActions.unlink(h.code)} disabled={!!lock}>فكّ الربط</Button>
                </>
              ) : (
                <Button variant="quiet" icon="link" onClick={onChangeGoal} disabled={!!lock}>ربط بهدف</Button>
              )}
            </span>
            {lock && <Why>{lock}</Why>}
          </dd>
        </div>
        <div>
          <dt>المدة</dt>
          <dd>{`من ${dayLong(x.startIso)} · `}{x.endIso ? `${ended ? 'انتهت' : 'تنتهي'} في ${dayLong(x.endIso)}` : 'مستمرة بلا نهاية'}</dd>
        </div>
      </dl>
    </Card>
  )
}

/** The group the habit shows in, then the optional cue «بعد…» (free text), edited in place. */
function CueRow({ h }: { h: Habit }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(h.cue ?? '')
  // after «حفظ الإشارة» or «إلغاء» the focus returns to the button that opened the field
  const opener = useRef<HTMLDivElement>(null)
  const wasEditing = useRef(false)
  useEffect(() => {
    if (wasEditing.current && !editing) opener.current?.querySelector<HTMLButtonElement>('button')?.focus()
    wasEditing.current = editing
  }, [editing])
  const save = () => {
    const before = h.cue ?? ''
    habitActions.setCue(h.code, text)
    setEditing(false)
    actions.toast(text.trim() ? 'حُفظت الإشارة' : 'حُذفت الإشارة', { undo: () => habitActions.setCue(h.code, before) })
  }
  return (
    <div className="hb-cue">
      <span>{groupTitle(h.group)}{h.cue ? <> · <b>{h.cue}</b></> : <span className="t-small"> · بلا «بعد…»</span>}</span>
      {editing ? (
        <div className="hb-cue-ed">
          <TextField label="بعد…" value={text} maxLength={80} placeholder="بعد كوب الماء" onChange={(e) => setText(e.target.value)} hint="ما تأتي العادة بعده. اختيارية." autoFocus />
          <span className="hb-plan-acts">
            <Button variant="tonal" icon="check" onClick={save}>حفظ الإشارة</Button>
            <Button variant="quiet" onClick={() => { setText(h.cue ?? ''); setEditing(false) }}>إلغاء</Button>
          </span>
        </div>
      ) : !h.archived && (
        <div ref={opener} className="hb-cue-open"><Button variant="quiet" icon="edit" onClick={() => { setText(h.cue ?? ''); setEditing(true) }} aria-label={h.cue ? 'تعديل الإشارة «بعد…»' : 'إضافة إشارة «بعد…»'}>{h.cue ? 'تعديل' : 'إضافة'}</Button></div>
      )}
    </div>
  )
}

/* ---------- the goal picker: one goal per habit (R8) ---------- */
/** The goals that can take a habit: their outcome has started. */
const CHOOSABLE = GOALS.filter((g) => OUTCOMES.find((o) => o.code === g.outcome)?.status !== 'not-started')

export function GoalLayer({ h, open, onClose }: { h: Habit; open: boolean; onClose: () => void }) {
  const layout = useLayout()
  const goal = useGoalOfHabit(h.code)
  const pick = (ref: string) => {
    if (ref !== goal?.ref) {
      if (goal) linkActions.change(h.code, ref)
      else linkActions.link(h.code, ref)
    }
    onClose()
  }
  const body = open ? (
    <div className="hb-goals">
      <ul className="hb-goal-list" aria-label="الأهداف">
        {CHOOSABLE.map((g) => (
          <li key={g.ref}>
            <button type="button" className="hb-goal" aria-pressed={g.ref === goal?.ref} onClick={() => pick(g.ref)} data-autofocus={g.ref === goal?.ref || undefined}>
              <span className="hb-goal-t"><Code>{g.outcome}</Code><span>{g.title}</span></span>
              <span className="t-small">{outcomeTitle(g.outcome)}</span>
              {g.ref === goal?.ref ? <Icon name="check" size="s" /> : null}
            </button>
          </li>
        ))}
      </ul>
      <p className="t-small">للعادة هدف واحد؛ اختيار هدف آخر ينقلها إليه.</p>
    </div>
  ) : null
  const title = goal ? 'تغيير الهدف المرتبط' : 'ربط بهدف'
  const description = `${h.title}.`
  const onOpenChange = (o: boolean) => { if (!o) onClose() }
  if (layout === 'phone') return <BottomSheet open={open} onOpenChange={onOpenChange} title={title} description={description}>{body}</BottomSheet>
  return <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}>{body}</Dialog>
}
