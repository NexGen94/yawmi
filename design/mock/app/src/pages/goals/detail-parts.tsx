/* The cards of a goal's detail page. Each edit of a plan field shows its new value at once with
   «معلّق · ينتظر Notion», goes to the log, and can be cancelled there or from the toast. Editing needs
   the connection (said once per card, not under every field: ع8); a task tick works offline. */
import { useState, type ReactNode } from 'react'
import { type Habit } from '@/data/mock'
import { findHabit } from '@/data/habits'
import { useTasksOfGoal } from '@/data/tasks'
import { actions, useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import {
  Badge, BottomSheet, Button, Card, CardHeader, CheckMark, Chip, Chips, Dialog, HabitRow, Icon, IconButton, PaceLines, Ring, SegBar, Segmented,
  Sparkline, TextField, Why, cx, usePageState,
} from '@/ui'
import { NText, PendingTag } from './bits'
import {
  dayLabel, EDIT_HINTS, EDIT_WORDS, goalActions, isLate, pendingOf, relative, useGoals, type Edit, type IndicatorConfig, type MilestoneRow,
} from './model'

/* ---------- one editable value: shown, «تعديل» opens it with «حفظ» and «إلغاء» ---------- */
export function EditValue({ label, value, display, pending, disabled, kind = 'text', options, onSave, context }: {
  label: string
  value: string
  display?: ReactNode
  pending?: boolean
  disabled?: boolean
  kind?: 'text' | 'date' | 'select'
  options?: readonly string[]
  onSave: (v: string) => void
  context: string
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value)
  if (kind === 'select' && open) {
    return (
      <div className="gl-ev gl-ev-open">
        <span className="gl-ev-l">{label}</span>
        <Chips label={`${label}: ${context}`}>
          {options!.map((o) => <Chip key={o} on={o === value} disabled={disabled} onClick={() => { onSave(o); setOpen(false) }}>{o}</Chip>)}
        </Chips>
        <div className="gl-acts"><Button variant="quiet" size="m" onClick={() => setOpen(false)}>إلغاء</Button></div>
      </div>
    )
  }
  if (open && kind !== 'select') {
    return (
      <form className="gl-ev gl-ev-open" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) { onSave(draft.trim()); setOpen(false) } }} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
        <TextField label={`${label}: ${context}`} type={kind === 'date' ? 'date' : 'text'} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
        <div className="gl-acts">
          <Button variant="tonal" size="m" icon="check" type="submit" disabled={!draft.trim()}>حفظ</Button>
          <Button variant="quiet" size="m" onClick={() => setOpen(false)}>إلغاء</Button>
        </div>
      </form>
    )
  }
  return (
    <div className="gl-ev">
      <span className="gl-ev-l">{label}</span>
      <span className="gl-ev-v">{display ?? (value || '—')}{pending && <PendingTag />}</span>
      <button type="button" className="btn quiet sm gl-ev-b" disabled={disabled} onClick={() => { setDraft(value); setOpen(true) }} aria-label={`تعديل ${label}: ${context}`}>تعديل</button>
    </div>
  )
}

/* ---------- the milestones, each a row with its check and its two editable values ---------- */
function MilestoneLine({ m, linkGoal }: { m: MilestoneRow; linkGoal?: boolean }) {
  const offline = usePageState() === 'offline'
  const edits = useGoals((s) => s.edits)
  const [open, setOpen] = useState(false)
  const pend = pendingOf(edits).filter((e) => e.target === m.id)
  const late = isLate(m)
  return (
    <li className={cx('gl-ms', late && 't-late', m.done && 'done')}>
      {/* the one «done» mark (src/ui CheckMark), the habit row's circle; a fixed name, the state in aria-pressed */}
      <CheckMark done={m.done} size="s" hue={late ? 'late' : 'hab'} disabled={offline} label={`إنجاز: ${m.title}`} onClick={() => goalActions.edit(m.goal, m.id, 'done', !m.done, m.title)} />
      <div className="grow">
        {linkGoal ? <a className="gl-ms-t" href={hrefOf(`goals/${m.goal}`)}>{m.title}</a> : <span className="gl-ms-t">{m.title}</span>}
        {m.criterion && <p className="t-small">{`المعيار: ${m.criterion}`}</p>}
        <span className="gl-ms-s">
          <span>{dayLabel(m.dueIso)}</span>
          {late ? <Badge tone="late">{relative(m.dueIso)}</Badge> : <span>{m.done ? 'منجزة' : relative(m.dueIso)}</span>}
          {m.evidence && <span>{`الدليل: ${m.evidence}`}</span>}
          {pend.length > 0 && <PendingTag compact />}
        </span>
        {open && (
          <div className="gl-ms-edit">
            <EditValue label="الموعد" context={m.title} kind="date" value={m.dueIso} display={dayLabel(m.dueIso)} pending={pend.some((e) => e.key === 'due')} disabled={offline} onSave={(v) => goalActions.edit(m.goal, m.id, 'due', v, m.title)} />
            <EditValue label="الدليل" context={m.title} value={m.evidence} pending={pend.some((e) => e.key === 'evidence')} disabled={offline} onSave={(v) => goalActions.edit(m.goal, m.id, 'evidence', v, m.title)} />
          </div>
        )}
      </div>
      <IconButton icon={open ? 'x' : 'edit'} label={`${open ? 'إغلاق تعديل' : 'تعديل الموعد والدليل'}: ${m.title}`} onClick={() => setOpen(!open)} />
    </li>
  )
}

export function MilestonesCard({ list, linkGoal, title = 'المحطات' }: { list: MilestoneRow[]; linkGoal?: boolean; title?: string }) {
  const offline = usePageState() === 'offline'
  const done = list.filter((m) => m.done).length
  return (
    <Card>
      <CardHeader icon="flag" hue="hab" title={title} sub={list.length ? `${done} من ${list.length} منجزة · بالموعد` : undefined} level={2} />
      {list.length === 0 ? <div className="state-msg gl-empty"><span className="tile t-hab"><Icon name="flag" /></span><h3>لا محطات بعد</h3><p>المحطات تُكتب في الخطة، وتظهر هنا بموعدها ودليلها، وتُنجَز من هنا.</p></div> : (
        <ul className="gl-ms-list">{list.map((m) => <MilestoneLine key={m.id} m={m} linkGoal={linkGoal} />)}</ul>
      )}
      {offline && list.length > 0 && <Why>الإنجاز والموعد والدليل تحتاج اتصالاً، لأنها تُكتب في الخطة.</Why>}
    </Card>
  )
}

/* ---------- the habits that serve the goal ---------- */
export function LinkedHabitsCard({ habits, newHref }: { habits: Habit[]; newHref: string }) {
  const today = useStore((s) => s.habitToday)
  return (
    <Card>
      <CardHeader icon="check" hue="hab" title="العادات المرتبطة" sub={habits.length ? 'تُسجَّل من هنا' : undefined} level={2} end={<a className="btn quiet" href={hrefOf(newHref)}>إضافة عادة</a>} />
      {habits.length === 0 ? <p className="t-label">لا عادات مرتبطة بهذا الهدف.</p> : (
        <div className="rows">
          {habits.map((h) => (
            <HabitRow
              key={h.code}
              habit={h}
              today={today[h.code] ?? { state: 'due', value: 0 }}
              linkTitle
              onTick={() => actions.tickHabit(h.code)}
              onUntick={() => actions.untickHabit(h.code)}
              onStep={() => actions.addStep(h.code)}
              onSkip={() => actions.skipHabit(h.code)}
              onUnskip={() => actions.unskipHabit(h.code)}
              onSlip={() => actions.slipHabit(h.code)}
            />
          ))}
        </div>
      )}
      {habits.length > 0 && <p className="t-small gl-adh">{habits.map((h) => `${h.title}: القوة ${h.strength}%، أطول سلسلة ${h.bestStreak}`).join(' · ')}</p>}
    </Card>
  )
}

/* ---------- the goal's own tasks ---------- */
export function TasksCard({ goal }: { goal: string }) {
  const tasks = useTasksOfGoal(goal)
  const offline = usePageState() === 'offline'
  const [title, setTitle] = useState('')
  const done = tasks.filter((t) => t.done).length
  return (
    <Card>
      <CardHeader icon="list" hue="foc" title="المهام" sub={tasks.length ? `${done} من ${tasks.length} منجزة` : undefined} level={2} />
      {tasks.length === 0 ? <p className="t-label">لا مهام بعد. المهمة خطوة صغيرة لهذا الهدف وحده.</p> : (
        <ul className="gl-tasks">
          {tasks.map((t) => (
            <li key={t.id}>
              <button type="button" className={cx('gl-task', t.done && 'done')} aria-pressed={t.done} onClick={() => goalActions.toggleTask(goal, t.id)}>
                <CheckMark done={t.done} size="s" hue="foc" />
                <span className="grow">{t.title}{t.due && !t.done && <small>{relative(t.due)}</small>}</span>
                {t.pending && <span className="gl-pend"><Icon name="cloud" size="xs" />بانتظار الإرسال</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="gl-addtask" onSubmit={(e) => { e.preventDefault(); if (title.trim()) { goalActions.addTask(goal, title.trim()); setTitle('') } }}>
        <TextField label="مهمة جديدة" placeholder="عنوان المهمة" value={title} maxLength={200} disabled={offline} onChange={(e) => setTitle(e.target.value)} />
        <Button variant="tonal" size="m" icon="plus" type="submit" disabled={offline || !title.trim()}>إضافة مهمة</Button>
      </form>
      {offline && <Why>إضافة مهمة تحتاج اتصالاً. التأشير يُحفظ على هذا الجهاز.</Why>}
    </Card>
  )
}

/* ---------- the log of edits: six states, in words ---------- */
export function EditLogCard({ list, titleOf }: { list: Edit[]; titleOf: (e: Edit) => string }) {
  const offline = usePageState() === 'offline'
  return (
    <Card>
      <CardHeader icon="edit" hue="ink" title="سجل التعديلات" sub="ما عُدّل من هنا وأين وصل" level={2} />
      {list.length === 0 ? <p className="t-label">لا تعديلات بعد.</p> : (
        <ul className="gl-log">
          {list.map((e) => {
            const open = e.status === 'pending' || e.status === 'conflict'
            const what = titleOf(e)
            return (
              <li key={e.id} className="gl-log-row" data-status={e.status}>
                <div className="gl-log-h">
                  <b>{`${what} · ${e.field}`}</b>
                  <Badge tone={e.status === 'conflict' || e.status === 'failed' ? 'late' : undefined}><NText>{EDIT_WORDS[e.status]}</NText></Badge>
                </div>
                <p>{`من «${e.before}» إلى «${e.after}»`}</p>
                <p className="t-small">{e.at}{EDIT_HINTS[e.status] && <> · <NText>{EDIT_HINTS[e.status]!}</NText></>}</p>
                {open && (
                  <div className="gl-acts">
                    {e.status === 'conflict' && <Button variant="quiet" size="m" icon="refresh" disabled={offline} onClick={() => goalActions.redo(e.id)} aria-label={`إعادة التعديل: ${what} · ${e.field}`}>إعادة التعديل</Button>}
                    <Button variant="quiet" size="m" icon="undo" disabled={offline} onClick={() => goalActions.cancel(e.id)} aria-label={`إلغاء التعديل: ${what} · ${e.field}`}>إلغاء التعديل</Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {offline && list.some((e) => e.status === 'pending' || e.status === 'conflict') && <Why>الإلغاء والإعادة يحتاجان اتصالاً.</Why>}
    </Card>
  )
}

/* ---------- the pace: two lines, the gap as a number and a word (from direction C) ---------- */
export function PaceCard({ actual, required, hue, what, deadline }: { actual: number[]; required: number[]; hue: 'hab' | 'foc' | 'late'; what: string; deadline: string }) {
  if (actual.length < 2) {
    return (
      <Card className="gl-pace">
        <CardHeader icon="pulse" hue="foc" title="الوتيرة" level={2} />
        <p className="t-label">لا وتيرة بعد. تُرسم من أول أسبوع فيه قراءة لهذا الهدف.</p>
      </Card>
    )
  }
  const a = actual[actual.length - 1], r = required[actual.length - 1]
  const gap = Math.round(a - r)
  const word = gap <= -3 ? 'متأخر عن المطلوب' : gap >= 3 ? 'متقدّم على المطلوب' : 'على الوتيرة'
  const tone = gap <= -3 ? 'late' : gap >= 3 ? 'foc' : 'hab'
  const projected = r > 0 ? Math.min(150, Math.round((a / r) * 100)) : 100
  const sign = gap > 0 ? `+${gap}` : gap < 0 ? `−${-gap}` : '0'
  return (
    <Card className="gl-pace" hue={hue}>
      <CardHeader icon="pulse" hue={tone} title="الوتيرة" sub="الفعلي مقابل المطلوب حتى اليوم، بالأسابيع من بداية الدورة" level={2} />
      <div className={cx('gl-gap', `t-${tone}`)}>
        <span className="n ltr">{sign}</span>
        <span className="gl-gap-w"><b>{gap === 0 ? 'لا فجوة' : `${Math.abs(gap)} نقطة`}</b><span>{word}</span></span>
      </div>
      <PaceLines actual={actual} required={required} hue={hue === 'late' ? 'late' : hue} height={130} labels={actual.map((_, i) => (i === 0 ? 'البداية' : i === actual.length - 1 ? 'اليوم' : String(i)))} spoken={`وتيرة ${what}: الفعلي ${Math.round(a)}% والمطلوب ${Math.round(r)}% حتى اليوم، ${word}`} />
      <dl className="gl-facts">
        <div><dt>الفعلي</dt><dd className="n">{`${Math.round(a)}%`}</dd></div>
        <div><dt>المطلوب اليوم</dt><dd className="n">{`${Math.round(r)}%`}</dd></div>
        <div><dt>بهذه الوتيرة عند الموعد</dt><dd className="n">{`${Math.min(100, projected)}%`}</dd></div>
        <div><dt>الموعد</dt><dd>{deadline}</dd></div>
      </dl>
    </Card>
  )
}

/* ---------- the indicator and its dialog «تخصيص وإضافة تذكير» ---------- */
const SOURCES = [{ id: 'milestones', label: 'المحطات' }, { id: 'linked_habits', label: 'العادات المرتبطة' }, { id: 'tasks', label: 'المهام' }] as const
const DISPLAYS = [{ id: 'ring', label: 'حلقة' }, { id: 'bar', label: 'شريط' }, { id: 'number', label: 'رقم' }, { id: 'sparkline', label: 'خط بياني' }] as const
export const DEFAULT_INDICATOR: IndicatorConfig = { source: 'milestones', display: 'ring', target: '', reminder: '', custom: false }

export function indicatorValue(cfg: IndicatorConfig, ms: MilestoneRow[], habits: Habit[], tasks: { done: boolean }[]) {
  if (cfg.source === 'milestones') {
    const d = ms.filter((m) => m.done).length, t = Number(cfg.target) || ms.length
    return t ? { pct: Math.round((d / t) * 100), text: `المحطات: ${d} من ${t}` } : { pct: null, text: '—', reason: 'لا محطات لهذا الهدف بعد' }
  }
  if (cfg.source === 'tasks') {
    const d = tasks.filter((x) => x.done).length, t = Number(cfg.target) || tasks.length
    return t ? { pct: Math.round((d / t) * 100), text: `المهام: ${d} من ${t}` } : { pct: null, text: '—', reason: 'لا مهام لهذا الهدف بعد' }
  }
  if (!habits.length) return { pct: null, text: '—', reason: 'لا عادات مرتبطة' }
  const avg = Math.round(habits.reduce((a, h) => a + h.strength, 0) / habits.length)
  return { pct: avg, text: `متوسط قوة ${habits.length === 1 ? 'العادة' : `${habits.length} عادات`}` }
}

export function IndicatorCard({ refId, title, ms, habits, tasks, spark }: { refId: string; title: string; ms: MilestoneRow[]; habits: Habit[]; tasks: { done: boolean }[]; spark: number[] }) {
  const cfg = useGoals((s) => s.indicators[refId]) ?? DEFAULT_INDICATOR
  const [open, setOpen] = useState(false)
  const v = indicatorValue(cfg, ms, habits, tasks)
  const shape = v.pct == null ? 'number' : cfg.display === 'sparkline' && spark.length < 2 ? 'number' : cfg.display
  return (
    <Card className="gl-ind">
      <CardHeader icon="target" hue="hab" title="المؤشر" sub={`المصدر: ${SOURCES.find((s) => s.id === cfg.source)!.label}${cfg.custom ? ' · مخصّص' : ''}${cfg.reminder ? ` · تذكير ${cfg.reminder}` : ''}`} level={2} />
      <div className={`gl-ind-body gl-shape-${shape}`}>
        {shape === 'ring' && (
          <div role="img" aria-label={`مؤشر ${title}: ${v.pct}%، ${v.text}`}><Ring value={v.pct} hue="hab" size={96}><span className="n">{`${v.pct}%`}</span></Ring></div>
        )}
        <div className="gl-ind-fig">
          {shape === 'number' && <span className="n gl-ind-n">{v.pct == null ? '—' : `${v.pct}%`}</span>}
          <p>{v.text}</p>
          {'reason' in v && v.reason && <p className="t-small">{v.reason}</p>}
        </div>
      </div>
      {shape === 'bar' && v.pct != null && <SegBar value={v.pct} caption={v.text} spoken={`مؤشر ${title}: ${v.pct}%`} inset />}
      {shape === 'sparkline' && <div className="spark t-hab gl-ind-spark" role="img" aria-label={`مؤشر ${title}: خط آخر 8 فترات، آخره ${spark[spark.length - 1]}%`}><Sparkline values={spark} width={260} height={56} /></div>}
      <Button variant="tonal" size="m" icon="bell" onClick={() => setOpen(true)} aria-haspopup="dialog">تخصيص وإضافة تذكير</Button>
      {open && <IndicatorLayer refId={refId} cfg={cfg} open={open} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function IndicatorLayer({ refId, cfg, open, onClose }: { refId: string; cfg: IndicatorConfig; open: boolean; onClose: () => void }) {
  const layout = useLayout()
  const offline = usePageState() === 'offline'
  const [d, setD] = useState<IndicatorConfig>(cfg)
  const [err, setErr] = useState('')
  const [time, setTime] = useState('')
  const wantsTarget = d.source !== 'linked_habits'
  const save = () => {
    if (wantsTarget && d.target && !(Number(d.target) > 0)) { setErr('المستهدف عدد موجب.'); return }
    goalActions.setIndicator(refId, { ...d, custom: true })
    onClose()
  }
  const body = (
    <div className="gl-form">
      <div><p className="field-l" id="gl-src">المصدر</p><Segmented label="المصدر" layout={layout === 'phone' ? 'wrap' : 'fill'} value={d.source} onChange={(id) => setD({ ...d, source: id as IndicatorConfig['source'] })} options={SOURCES.map((s) => ({ ...s }))} /></div>
      {wantsTarget && <TextField label="المستهدف" hint="اختياري. بلا مستهدف يُقاس على العدد كله." inputMode="numeric" value={d.target} error={err || undefined} onChange={(e) => { setD({ ...d, target: e.target.value }); setErr('') }} />}
      <div><p className="field-l">العرض</p><Segmented label="العرض" layout={layout === 'phone' ? 'wrap' : 'fill'} value={d.display} onChange={(id) => setD({ ...d, display: id as IndicatorConfig['display'] })} options={DISPLAYS.map((s) => ({ ...s }))} /></div>
      <div className="gl-rem">
        <p className="field-l">التذكير</p>
        {d.reminder ? (
          <div className="gl-rem-row"><Icon name="bell" size="s" /><span className="grow">{`كل يوم ${d.reminder}`}</span><Button variant="danger" size="m" onClick={() => setD({ ...d, reminder: '' })}>حذف التذكير</Button></div>
        ) : (
          <div className="gl-rem-add">
            <TextField label="وقت التذكير" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            <Button variant="tonal" size="m" icon="plus" disabled={!time} onClick={() => setD({ ...d, reminder: time })}>إضافة تذكير</Button>
          </div>
        )}
      </div>
      {offline && <Why>الحفظ يحتاج اتصالاً، لأن المؤشر يُحفظ في الإعدادات.</Why>}
    </div>
  )
  const footer = (
    <div className="gl-acts">
      <Button variant="primary" icon="check" disabled={offline} onClick={save}>حفظ المؤشر</Button>
      <Button variant="quiet" disabled={offline || !cfg.custom} onClick={() => { goalActions.setIndicator(refId, null); onClose() }}>إعادة إلى الافتراض</Button>
    </div>
  )
  const onOpenChange = (o: boolean) => !o && onClose()
  return layout === 'phone'
    ? <BottomSheet open={open} onOpenChange={onOpenChange} title="تخصيص المؤشر" description="ما يُقاس، وكيف يُعرض، وتذكيره" footer={footer}>{body}</BottomSheet>
    : <Dialog open={open} onOpenChange={onOpenChange} title="تخصيص المؤشر" description="ما يُقاس، وكيف يُعرض، وتذكيره" footer={footer}>{body}</Dialog>
}

export const HABIT_BY_CODE = (code: string) => findHabit(code)
