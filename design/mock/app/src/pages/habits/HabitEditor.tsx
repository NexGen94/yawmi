/* محرّر العادة: جديدة (#habits/new)، ومن هدف (#habits/new?source=goal أو ?goal=<ref>)، وتعديل
   (#habits/<code>/edit). The twelve fields of the app and its live summary, in three cards; «حفظ العادة»
   is the ONE primary and stays in reach: in the side column on 1440 (sticky), in a glass bar above the
   tab bar on 390, with «إلغاء» beside it (01-discovery ع19). Validation is said under each field and
   counted beside the button; the first wrong field takes the focus. A saved habit opens its page with
   a toast that names it (ع6). Locks of the app: a habit from the plan changes only its anchor,
   reminders and identity; the type cannot flip between build and abstain once logged; abstain is
   daily yes/no with target 1; average is a daily count. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { GOALS, TODAY, type Habit } from '@/data/mock'
import { actions } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  Banner, Button, Card, CardHeader, Chip, Chips, Code, Disclosure, Icon, cx, Segmented, Skeleton, StateFrame, TextArea, DateField, TextField, Why,
  SaveDock,
} from '@/ui'
import { extraOf, findHabit, hbActions, useHb } from './hb-store'
import {
  addDays, amount, clock, dayLong, daysBetween, daysWord, everyWord, groupTitle, outcomeTitle, WEEKDAY_FULL,
} from './hb-format'
import { ReminderEditor } from './Indicator'
import { draftFor, GOAL_CHOICES, type Reminder } from './mock-extra'
import './habits.css'

type HType = 'yesno' | 'count' | 'duration' | 'average' | 'abstain'
type Unit = '' | 'session' | 'min' | 'hour'
type Period = 'day' | 'week' | 'month'
type Sched = 'every_day' | 'weekdays' | 'every_n'
type Dur = '7' | '30' | '66' | '100' | 'custom' | 'open'
type Anchor = 'wake' | 'day' | 'night'

interface Form {
  source: 'free' | 'goal'
  goalRef: string | null
  outcome: string | null
  title: string
  type: HType
  unit: Unit
  target: string
  period: Period
  schedule: Sched
  weekdays: number[]
  everyN: string
  anchorDay: string
  start: string
  end: string
  dur: Dur
  anchor: Anchor
  identity: string
  reminders: Reminder[]
}

const TODAY_ISO = TODAY.iso
const TYPES: { id: HType; label: string }[] = [
  { id: 'yesno', label: 'نعم أو لا' },
  { id: 'count', label: 'عدد' },
  { id: 'duration', label: 'مدة' },
  { id: 'average', label: 'متوسط' },
  { id: 'abstain', label: 'امتناع' },
]
const PERIODS: { id: Period; label: string }[] = [
  { id: 'day', label: 'يومية' },
  { id: 'week', label: 'أسبوعية' },
  { id: 'month', label: 'شهرية' },
]
const SCHEDS: { id: Sched; label: string }[] = [
  { id: 'every_day', label: 'كل يوم' },
  { id: 'weekdays', label: 'أيام محددة' },
  { id: 'every_n', label: 'كل عدة أيام' },
]
const DURS: { id: Dur; label: string }[] = [
  { id: '7', label: '7 أيام' },
  { id: '30', label: '30 يوماً' },
  { id: '66', label: '66 يوماً' },
  { id: '100', label: '100 يوم' },
  { id: 'custom', label: 'مخصص' },
  { id: 'open', label: 'مستمرة' },
]
const ANCHORS: { id: Anchor; label: string }[] = [
  { id: 'wake', label: 'بعد الاستيقاظ' },
  { id: 'day', label: 'خلال اليوم' },
  { id: 'night', label: 'قبل النوم' },
]
const UNIT_WORD: Record<Unit, string> = { '': 'مرة', session: 'جلسة', min: 'دقيقة', hour: 'ساعة' }
const PERIOD_NEED: Record<Period, string> = { day: 'المطلوب يومياً', week: 'المطلوب أسبوعياً', month: 'المطلوب شهرياً' }
const PERIOD_DAYS: Record<Period, number> = { day: 1, week: 7, month: 28 }

/* ---------- the form from a habit, or empty ---------- */
function durOf(start: string, end: string): Dur {
  if (!end) return 'open'
  const n = (daysBetween(start, end) ?? -2) + 1
  return (['7', '30', '66', '100'] as const).find((d) => Number(d) === n) ?? 'custom'
}
function fromHabit(h: Habit): Form {
  const x = extraOf(h.code)
  const type: HType = h.kind === 'boolean' ? 'yesno' : h.kind
  const unit: Unit = h.kind === 'duration' ? 'min' : h.kind === 'count' && h.unit === 'جلسة' ? 'session' : ''
  return {
    source: h.goalRef ? 'goal' : 'free', goalRef: h.goalRef ?? null, outcome: h.outcome ?? null,
    title: h.title, type, unit, target: String(h.kind === 'abstain' ? 1 : h.target), period: h.period,
    schedule: x.everyN ? 'every_n' : x.weekdays ? 'weekdays' : 'every_day', weekdays: x.weekdays ?? [], everyN: String(x.everyN ?? 2),
    anchorDay: x.startIso, start: x.startIso, end: x.endIso ?? '', dur: durOf(x.startIso, x.endIso ?? ''),
    anchor: h.group, identity: h.identity ?? '', reminders: x.reminders.map((r) => ({ ...r, days: [...r.days] })),
  }
}
function emptyForm(source: 'free' | 'goal'): Form {
  return {
    source, goalRef: null, outcome: null, title: '', type: 'yesno', unit: '', target: '1', period: 'day', schedule: 'every_day',
    weekdays: [], everyN: '2', anchorDay: TODAY_ISO, start: TODAY_ISO, end: '', dur: 'open', anchor: 'day', identity: '', reminders: [],
  }
}
function withType(f: Form, type: HType): Form {
  switch (type) {
    case 'yesno': return { ...f, type, unit: '', target: f.period === 'day' ? '1' : String(Math.min(PERIOD_DAYS[f.period], Number(f.target) || 1)) }
    case 'count': return { ...f, type, unit: f.unit === 'session' ? 'session' : '' }
    case 'duration': return { ...f, type, unit: f.unit === 'hour' ? 'hour' : 'min', target: f.type === 'duration' ? f.target : '20' }
    case 'average': return { ...f, type, unit: '', period: 'day' }
    case 'abstain': return { ...f, type, unit: '', target: '1', period: 'day', schedule: 'every_day' }
  }
}

/* ---------- validation ---------- */
type Errors = Partial<Record<'goal' | 'title' | 'target' | 'weekdays' | 'everyN' | 'end' | 'identity' | 'reminders', string>>
function validate(f: Form): Errors {
  const e: Errors = {}
  if (f.source === 'goal' && !f.goalRef) e.goal = 'يُختار هدف من القائمة، أو يُختار المصدر «حرة».'
  const title = f.title.trim()
  if (!title) e.title = 'العنوان مطلوب.'
  else if ([...title].length > 200) e.title = 'العنوان لا يتجاوز 200 حرف.'
  const n = Number(f.target)
  if (f.type !== 'abstain') {
    if (f.target.trim() === '' || !Number.isFinite(n) || n <= 0) e.target = 'الهدف في الفترة عدد موجب.'
    else if (f.type === 'yesno' && !Number.isInteger(n)) e.target = 'هدف عادة نعم أو لا عدد صحيح.'
    else if (f.type === 'yesno' && n > PERIOD_DAYS[f.period]) e.target = f.period === 'day' ? 'العادة اليومية بنعم أو لا هدفها 1.' : `هدف عادة نعم أو لا لا يتجاوز عدد أيام الفترة (${PERIOD_DAYS[f.period]}).`
  }
  if (f.period === 'day' && f.schedule === 'weekdays' && f.weekdays.length === 0) e.weekdays = 'الأيام المحددة تحتاج يوماً واحداً على الأقل.'
  if (f.period === 'day' && f.schedule === 'every_n') {
    const k = Number(f.everyN)
    if (!Number.isInteger(k) || k < 2 || k > 365) e.everyN = 'التكرار عدد صحيح من 2 إلى 365.'
  }
  if (f.end && (daysBetween(f.start, f.end) ?? -1) < 0) e.end = '«إلى» في يوم «من» أو بعده.'
  if ([...f.identity.trim()].length > 300) e.identity = 'جملة الهوية لا تتجاوز 300 حرف.'
  if (f.reminders.some((r) => r.days.length === 0)) e.reminders = 'كل تذكير يحتاج يوماً واحداً على الأقل.'
  return e
}
const FIELD_ID: Record<keyof Errors, string> = {
  goal: 'hb-goals', title: 'hb-f-title', target: 'hb-f-target', weekdays: 'hb-f-days', everyN: 'hb-f-n', end: 'hb-f-end', identity: 'hb-f-id', reminders: 'hb-rems-h',
}

/* ---------- the live summary ---------- */
function summaryLines(f: Form): string[] {
  const out: string[] = []
  if (f.outcome) out.push(`يخدم الهدف الكبير «${outcomeTitle(f.outcome)}»`)
  out.push(`تبدأ في ${dayLong(f.start)}`)
  if (!f.end) out.push('مستمرة بلا نهاية')
  else {
    out.push(`تنتهي في ${dayLong(f.end)}`)
    const d = daysBetween(f.start, f.end)
    if (d != null && d >= 0) out.push(`المدة: ${amount(d + 1, 'يوم')}`)
  }
  const n = Number(f.target)
  if (f.type === 'abstain') out.push('الأيام النظيفة تُحسب كل يوم ما لم يُسجَّل انزلاق.')
  else if (n > 0) {
    if (f.type === 'average') out.push(`المتوسط المطلوب يومياً: ${n}`, 'يُحسب من آخر 7 أيام.')
    else if (f.type === 'yesno') out.push(f.period === 'day' ? 'المطلوب يومياً: مرة واحدة' : `${PERIOD_NEED[f.period]}: ${amount(n, 'يوم')}`)
    else {
      out.push(`${PERIOD_NEED[f.period]}: ${amount(n, UNIT_WORD[f.unit])}`)
      if (f.type === 'duration' && f.period !== 'day') out.push(`المطلوب يومياً: ${amount(Math.ceil(n / PERIOD_DAYS[f.period]), UNIT_WORD[f.unit])} تقريباً`)
    }
  }
  if (f.period === 'day') out.push(f.schedule === 'every_day' ? 'تُستحق كل يوم' : f.schedule === 'weekdays' ? `تُستحق: ${daysWord(f.weekdays)}` : `تُستحق ${everyWord(Number(f.everyN) || 2)} من ${dayLong(f.anchorDay)}`)
  out.push(`تظهر في «${groupTitle(f.anchor)}»`)
  out.push(f.reminders.length === 0 ? 'بلا تذكير' : f.reminders.map((r) => `تذكير ${clock(r.time)} ${daysWord(r.days)}`).join('، '))
  return out
}

/* ---------- a labelled group of controls with the app's lock and error ---------- */
function Group({ label, children, hint, error, id }: { label: string; children: ReactNode; hint?: string; error?: string; id?: string }) {
  return (
    <fieldset className="hb-fs" id={id} tabIndex={id ? -1 : undefined}>
      <legend className="field-l">{label}</legend>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-err" role="alert"><Icon name="alert" size="xs" />{error}</span>}
    </fieldset>
  )
}

/* ---------- the page ---------- */
export default function HabitEditor({ params, query }: PageProps) {
  const code = params.code
  const hbs = useHb((s) => s)
  const original = code ? findHabit(code, hbs) : undefined
  const { pageState } = useMock()
  if (code && (!original || pageState === 'empty')) {
    return (
      <>
        <PageHeader title="تعديل العادة" back="habits" crumbs={[{ label: 'العادات', to: 'habits' }, { label: 'تعديل العادة' }]} />
        <Card>
          <StateFrame state="empty" skeleton={null} empty={{ icon: 'search', title: 'لا توجد عادة بهذا الرمز', text: 'ربما تغيّر رابطها. العادات كلها في صفحتها.', action: <Button variant="tonal" icon="back" to="habits">العادات</Button> }}>{null}</StateFrame>
        </Card>
      </>
    )
  }
  const key = code ?? `new|${query.goal ?? ''}|${query.source ?? ''}`
  // (features round) `return`: where a save lands (the goal page that opened «عادة جديدة»); internal
  // hash routes only: no scheme, no «//», no «#»
  const back = query.return && /^[a-z][\w/-]*(\?[\w=&%.-]*)?$/i.test(query.return) ? query.return : undefined
  return <Editor key={key} original={original} goal={query.goal} chooseGoal={query.source === 'goal'} returnTo={back} />
}

function Editor({ original, goal, chooseGoal, returnTo }: { original?: Habit; goal?: string; chooseGoal: boolean; returnTo?: string }) {
  const layout = useLayout()
  const { pageState } = useMock()
  const offline = pageState === 'offline'
  const isNew = !original
  const system = !!original && !!extraOf(original.code).system
  const polarityLocked = !!original // a habit from mock.ts has logs
  const [form, setForm] = useState<Form>(() => (original ? fromHabit(original) : emptyForm(goal || chooseGoal ? 'goal' : 'free')))
  const [tried, setTried] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [drafting, setDrafting] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const errors = useMemo(() => (tried ? validate(pageState === 'empty' ? { ...form, source: 'free' } : form) : {}), [tried, form, pageState])
  const count = Object.keys(errors).length
  const set = (patch: Partial<Form>) => { setForm((f) => ({ ...f, ...patch })); setMessage(null) }

  const pick = (ref: string) => {
    setDrafting(ref)
    window.setTimeout(() => {
      const d = draftFor(ref)
      const g = GOALS.find((x) => x.ref === ref)
      setForm((f) => ({ ...f, goalRef: ref, outcome: g?.outcome ?? null, title: d.title, type: d.type, unit: d.unit, target: String(d.target), period: d.period, anchor: d.anchor, schedule: 'every_day' }))
      setDrafting(null)
    }, 500)
  }
  // a link from a goal page (?goal=) asks for its draft on opening
  const asked = useRef(false)
  useEffect(() => {
    if (goal && !asked.current && GOALS.some((g) => g.ref === goal)) {
      asked.current = true
      pick(goal)
    }
  }, [goal])

  const save = () => {
    setTried(true)
    const e = validate(noGoals ? { ...form, source: 'free' } : form)
    const keys = Object.keys(e) as (keyof Errors)[]
    if (keys.length) {
      setMessage(null)
      window.setTimeout(() => {
        const el = document.getElementById(FIELD_ID[keys[0]])
        el?.focus()
        el?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      }, 0)
      return
    }
    setSaving(true)
    window.setTimeout(() => {
      setSaving(false)
      if (pageState === 'error') {
        setMessage('تعذّر الحفظ الآن، ولم يتغيّر شيء مما هو محفوظ. النموذج باقٍ كما هو، ويمكن الحفظ ثانية.')
        return
      }
      const h = toHabit(form, original)
      const days = form.period === 'day' && form.schedule === 'weekdays' ? form.weekdays : undefined
      hbActions.saveHabit(h, { reminders: form.reminders, startIso: form.start, endIso: form.end || null, everyN: form.period === 'day' && form.schedule === 'every_n' ? Number(form.everyN) : undefined, weekdays: days, short: h.title.split(' ').slice(0, 2).join(' ') }, isNew)
      // created from a goal and going back to it: the toast says where it now is (research §3.3)
      const underGoal = isNew && returnTo?.startsWith('goals/') && h.goalRef ? GOALS.find((g) => g.ref === h.goalRef) : undefined
      actions.toast(underGoal ? `أُضيفت «${h.title}» تحت الهدف: ${underGoal.title}` : isNew ? `أُنشئت العادة: ${h.title}` : `حُفظت التعديلات: ${h.title}`)
      navigate(returnTo ?? `habits/${h.code}`)
    }, 450)
  }
  const cancel = () => navigate(returnTo ?? (original ? `habits/${original.code}` : 'habits'))

  const abstain = form.type === 'abstain'
  const noGoals = isNew && pageState === 'empty'
  const average = form.type === 'average'
  const lockAll = system
  const typeHint = system ? undefined : polarityLocked ? 'لا يمكن تغيير النوع بين البناء والامتناع بعد تسجيل العادة.' : undefined
  const typeOpts = TYPES.map((o) => ({ ...o, disabled: lockAll || (polarityLocked && (o.id === 'abstain') !== (original?.kind === 'abstain')) }))
  const lockHint = abstain ? 'عادة الامتناع يومية بنعم أو لا، وهدفها 1.' : average ? 'المتوسط عدّ يومي.' : undefined

  const title = isNew ? (form.source === 'goal' ? 'عادة من هدف' : 'عادة جديدة') : 'تعديل العادة'
  const header = (
    <PageHeader
      title={title}
      back={original ? `habits/${original.code}` : 'habits'}
      crumbs={original ? [{ label: 'العادات', to: 'habits' }, { label: original.title, to: `habits/${original.code}` }, { label: 'تعديل' }] : [{ label: 'العادات', to: 'habits' }, { label: title }]}
      meta={original ? original.title : 'تُحفظ عند «حفظ العادة»، ولا شيء يُحفظ قبله.'}
    />
  )

  const targetField = (
    <TextField id="hb-f-target" label={average ? 'المتوسط المطلوب يومياً' : 'الهدف في الفترة'} inputMode="decimal" dir="ltr" value={form.target} onChange={(e) => set({ target: e.target.value })} disabled={lockAll || abstain} error={errors.target} hint={abstain ? lockHint : form.type === 'yesno' ? 'كم مرة في الفترة.' : `بوحدة «${UNIT_WORD[form.unit]}».`} />
  )
  const periodGroup = (
      <Group label="الفترة" hint={(abstain || average) && !lockAll ? lockHint : undefined}>
        <Segmented label="الفترة" layout="fill" value={form.period} onChange={(v) => set({ period: v as Period, ...(form.type === 'yesno' ? { target: v === 'day' ? '1' : form.target } : {}) })} options={PERIODS.map((o) => ({ ...o, disabled: lockAll || abstain || average }))} />
      </Group>
  )
  const weekdaysBlock = (
    <Group label="أيام الأسبوع" error={errors.weekdays} id="hb-f-days">
      <Chips label="أيام الأسبوع">
        {WEEKDAY_FULL.map((d, i) => <Chip key={d} disabled={lockAll} on={form.weekdays.includes(i)} onClick={() => set({ weekdays: form.weekdays.includes(i) ? form.weekdays.filter((x) => x !== i) : [...form.weekdays, i].sort() })}>{d}</Chip>)}
      </Chips>
    </Group>
  )
  const scheduleBlock = (
    <>
  {form.period === 'day' ? (
    <>
      <Group label="الجدول">
        <Segmented label="الجدول" layout="scroll" value={form.schedule} onChange={(v) => set({ schedule: v as Sched })} options={SCHEDS.map((o) => ({ ...o, disabled: lockAll || abstain }))} />
      </Group>
      {form.schedule === 'every_n' && (
        <div className="hb-pair">
          <TextField id="hb-f-n" label="التكرار كل كم يوماً" inputMode="numeric" dir="ltr" value={form.everyN} onChange={(e) => set({ everyN: e.target.value })} disabled={lockAll} error={errors.everyN} hint="من 2 إلى 365." />
          <DateField label="يوم المرساة" value={form.anchorDay} onChange={(iso) => set({ anchorDay: iso || form.start })} disabled={lockAll} words={dayLong(form.anchorDay)} />
        </div>
      )}
    </>
  ) : (
    <p className="t-small">العادة {form.period === 'week' ? 'الأسبوعية' : 'الشهرية'} بلا جدول أيام: فترتها هي الوحدة.</p>
  )}
    </>
  )
  const simple = !lockAll && !abstain && !average
  const advOpen = !!(errors.target || errors.weekdays || errors.everyN)

  const habitCard = (
    <Card className="hb-form" aria-labelledby="hb-c1">
      <CardHeader title="العادة" level={2} id="hb-c1" />
      {system && <Banner tone="info" icon="layers">عادة من الخطة: يُعدَّل المرسى والتذكيرات وجملة الهوية فقط.</Banner>}
      {isNew ? (
        <>
          <Group label="المصدر">
            <Segmented label="المصدر" layout="fit" value={noGoals ? 'free' : form.source} onChange={(v) => set({ source: v as 'free' | 'goal', ...(v === 'free' ? { goalRef: null, outcome: null } : {}) })} options={[{ id: 'free', label: 'حرة' }, { id: 'goal', label: 'من هدف', disabled: noGoals }]} />
          </Group>
          {noGoals ? (
            <div className="hb-nogoals"><StateFrame state="empty" skeleton={null} empty={{ icon: 'target', hue: 'foc', title: 'لا أهداف بعد', text: '«من هدف» يعمل حين تصل الأهداف من الخطة. والعادة الحرة تُنشأ الآن.' }}>{null}</StateFrame></div>
          ) : form.source === 'goal' && <GoalPicker selected={form.goalRef} busy={drafting} onPick={pick} error={errors.goal} offline={offline} />}
        </>
      ) : (
        form.outcome && <p className="hb-linked"><Icon name="link" size="xs" />مرتبطة بهدف في الخطة · <Code>{form.outcome}</Code></p>
      )}
      <TextField id="hb-f-title" label="العنوان" value={form.title} onChange={(e) => set({ title: e.target.value })} disabled={lockAll} maxLength={220} error={errors.title} placeholder="مثل: قراءة 20 دقيقة" />
      {!lockAll && !abstain && !average && (
        <Group label="كم مرة؟" hint="الأسبوعية أكثر مرونة: يُختار عدد المرات، وتبقى الأيام مفتوحة. لا لوم على يوم يمرّ.">
          <div className="hb-rhythm" role="radiogroup" aria-label="كم مرة؟">
            <button type="button" role="radio" aria-checked={form.period === 'day' && form.schedule !== 'weekdays'} className="hb-rh" onClick={() => set({ period: 'day', schedule: 'every_day', ...(form.type === 'yesno' ? { target: '1' } : {}) })}>
              <b>كل يوم</b><small>عادة يومية</small>
            </button>
            <button type="button" role="radio" aria-checked={form.period === 'day' && form.schedule === 'weekdays'} className="hb-rh" onClick={() => set({ period: 'day', schedule: 'weekdays', weekdays: form.weekdays.length ? form.weekdays : [0, 1, 2, 3, 4], ...(form.type === 'yesno' ? { target: '1' } : {}) })}>
              <b>أيام محددة</b><small>اختيار الأيام يدوياً</small>
            </button>
            {/* the radio is the button; the stepper is its SIBLING (a control inside a radio is invalid ARIA) */}
            <div className={cx('hb-rh-wrap', form.period === 'week' && 'on')}>
              <button type="button" role="radio" aria-checked={form.period === 'week'} className="hb-rh week"
                onClick={() => { if (form.period !== 'week') set({ period: 'week', ...(form.type === 'yesno' ? { target: '3' } : {}) }) }}>
                <b>{form.period === 'week' && form.type === 'yesno' ? `${amount(Math.max(1, Math.min(6, Number(form.target) || 3)), 'مرة')} في الأسبوع` : 'مرات في الأسبوع'}</b>
                <small>مرونة بلا لوم</small>
              </button>
              {form.period === 'week' && form.type === 'yesno' && (
                <span className="hb-step">
                  <button type="button" className="icbtn" aria-label="أقل بمرة" disabled={Number(form.target) <= 1} onClick={() => set({ target: String(Math.max(1, (Number(form.target) || 3) - 1)) })}><Icon name="dash" /></button>
                  <span className="n" role="status" aria-live="polite" aria-atomic="true"><span aria-hidden="true">{Math.max(1, Math.min(6, Number(form.target) || 3))}</span><span className="sr">{amount(Math.max(1, Math.min(6, Number(form.target) || 3)), 'مرة')} في الأسبوع</span></span>
                  <button type="button" className="icbtn" aria-label="أكثر بمرة" disabled={Number(form.target) >= 6} onClick={() => set({ target: String(Math.min(6, (Number(form.target) || 3) + 1)) })}><Icon name="plus" /></button>
                </span>
              )}
            </div>
          </div>
        </Group>
      )}
      <Group label="النوع" hint={typeHint}>
        <Segmented label="النوع" layout="scroll" value={form.type} onChange={(v) => { setForm((f) => withType(f, v as HType)); setMessage(null) }} options={typeOpts} />
      </Group>
      {(form.type === 'count' || form.type === 'duration') && (
        <Group label="الوحدة">
          <Segmented label="الوحدة" layout="fit" value={form.unit} onChange={(v) => set({ unit: v as Unit })} options={(form.type === 'duration' ? [{ id: 'min', label: 'دقيقة' }, { id: 'hour', label: 'ساعة' }] : [{ id: '', label: 'بلا وحدة' }, { id: 'session', label: 'جلسة' }]).map((o) => ({ ...o, disabled: lockAll }))} />
        </Group>
      )}
      {simple ? (
        <>
          {/* the weekday chips stay in view: choosing «أيام محددة» above must show them at once */}
          {form.period === 'day' && form.schedule === 'weekdays' && weekdaysBlock}
          {form.type !== 'yesno' && <div className="hb-pair">{targetField}</div>}
          {/* (W8) «كم مرة؟» is the one control; the older period, exact target and schedule are folded here */}
          <Disclosure key={advOpen ? 'adv-open' : 'adv-shut'} summary="متقدّم" note="الفترة والجدول والهدف الدقيق" defaultOpen={advOpen}>
            <div className="hb-adv">
              <div className="hb-pair">
                {form.type === 'yesno' && targetField}
                {periodGroup}
              </div>
              {scheduleBlock}
            </div>
          </Disclosure>
        </>
      ) : (
        <>
          <div className="hb-pair">
            {targetField}
            {periodGroup}
          </div>
          {form.period === 'day' && form.schedule === 'weekdays' && weekdaysBlock}
          {scheduleBlock}
        </>
      )}
    </Card>
  )

  const spanCard = (
    <Card className="hb-form" aria-labelledby="hb-c2">
      <CardHeader title="الفترة والإشارة" level={2} id="hb-c2" />
      <div className="hb-pair">
        <DateField label="من" value={form.start} onChange={(iso) => { const v = iso || form.start; set({ start: v, ...(form.dur !== 'open' && form.dur !== 'custom' ? { end: addDays(v, Number(form.dur) - 1) } : {}) }) }} disabled={lockAll} words={dayLong(form.start)} />
        {form.dur === 'open' ? (
          <div><span className="field-l">إلى</span><p className="hb-open">بلا نهاية</p></div>
        ) : (
          <DateField id="hb-f-end" label="إلى" value={form.end} onChange={(v) => { set({ end: v, dur: durOf(form.start, v) === 'open' ? 'custom' : durOf(form.start, v) }) }} disabled={lockAll} error={errors.end} words={form.end ? dayLong(form.end) : undefined} />
        )}
      </div>
      <Group label="طول الفترة">
        <Chips label="طول الفترة">
          {DURS.map((d) => (
            <Chip key={d.id} disabled={lockAll} on={form.dur === d.id} onClick={() => set({ dur: d.id, end: d.id === 'open' ? '' : d.id === 'custom' ? form.end || addDays(form.start, 29) : addDays(form.start, Number(d.id) - 1) })}>{d.label}</Chip>
          ))}
        </Chips>
      </Group>
      <Group label="الإشارة" hint="المجموعة التي تظهر فيها العادة في الرئيسية والعادات.">
        <Segmented label="الإشارة" layout="scroll" value={form.anchor} onChange={(v) => set({ anchor: v as Anchor })} options={ANCHORS} />
      </Group>
    </Card>
  )

  const idCard = (
    <Card className="hb-form" aria-labelledby="hb-c3">
      <CardHeader title="الهوية والتذكيرات" level={2} id="hb-c3" />
      <TextArea id="hb-f-id" label="جملة الهوية" rows={3} value={form.identity} onChange={(e) => set({ identity: e.target.value })} error={errors.identity} hint="جملة قصيرة بكلمات صاحب العادة تصف ما تصنعه العادة. تظهر في صفحة العادة. اختيارية." />
      <section className="hb-rems" aria-labelledby="hb-rems-h">
        <h3 id="hb-rems-h" className="field-l" tabIndex={-1}>التذكيرات</h3>
        {form.reminders.length === 0 && <p className="t-small">لا تذكيرات بعد.</p>}
        {form.reminders.map((r, i) => (
          <ReminderEditor key={i} n={i + 1} r={r} onChange={(x) => set({ reminders: form.reminders.map((y, j) => (j === i ? x : y)) })} onRemove={() => set({ reminders: form.reminders.filter((_, j) => j !== i) })} error={tried && r.days.length === 0 ? 'يوم واحد على الأقل.' : undefined} />
        ))}
        <Button variant="tonal" icon="plus" size="m" disabled={form.reminders.length >= 3} onClick={() => set({ reminders: [...form.reminders, { time: '07:00', days: [0, 1, 2, 3, 4, 5, 6] }] })}>إضافة تذكير</Button>
        {form.reminders.length >= 3 && <Why>ثلاثة تذكيرات على الأكثر.</Why>}
      </section>
    </Card>
  )

  const saveBtns = (
    <>
      <Button variant="primary" icon="check" onClick={save} loading={saving} disabled={offline || drafting !== null}>حفظ العادة</Button>
      <Button variant="quiet" onClick={cancel}>إلغاء</Button>
    </>
  )
  const saveNotes = (
    <>
      {offline && <Why>«حفظ العادة» ينتظر عودة الاتصال.</Why>}
      {drafting && <Why>تُملأ الحقول من الهدف المختار…</Why>}
      {count > 0 && <p className="field-err" role="alert"><Icon name="alert" size="xs" />{count === 1 ? 'حقل واحد يحتاج تصحيحاً قبل الحفظ.' : count === 2 ? 'حقلان يحتاجان تصحيحاً قبل الحفظ.' : `${count} حقول تحتاج تصحيحاً قبل الحفظ.`}</p>}
      {message && <p className="field-err" role="alert"><Icon name="alert" size="xs" />{message}</p>}
    </>
  )
  const summary = (
    <Card className="hb-sum" aria-labelledby="hb-sum-h">
      <CardHeader icon="list" hue="hab" title="ملخص العادة" sub="يتبع الحقول كما تُكتب" level={2} id="hb-sum-h" />
      <ul className="hb-sum-lines" aria-live="polite">
        {form.title.trim() && <li className="hb-sum-title">{form.title.trim()}</li>}
        {summaryLines(form).map((l) => <li key={l}>{l}</li>)}
      </ul>
      {layout === 'desk' && <div className="hb-sum-acts">{saveBtns}</div>}
      {layout === 'desk' && saveNotes}
    </Card>
  )
  const errorText = isNew ? 'تعذّر تحديث قائمة الأهداف الآن. هذه آخر نسخة محفوظة منها، والحفظ قد يتعذّر.' : 'تعذّر تحميل أحدث نسخة من العادة. هذه آخر نسخة محفوظة، والحفظ قد يتعذّر.'

  const offlineText = 'الحفظ يحتاج اتصالاً. الحقول تبقى كما كُتبت على هذا الجهاز حتى يعود، ولم يتغيّر شيء مما هو محفوظ.'
  if (layout !== 'desk') {
    return (
      <>
        {header}
        <StateFrame skeleton={<EditorSkeleton />} errorText={errorText} offlineText={offlineText} className="hb-col">
          {habitCard}
          {spanCard}
          {idCard}
          {summary}
        </StateFrame>
        <SaveDock label="حفظ العادة" className="hb-savebar">
          <div className="hb-savebar-in">{saveBtns}</div>
          {saveNotes}
        </SaveDock>
      </>
    )
  }
  return (
    <>
      {header}
      <StateFrame skeleton={<EditorSkeleton desk />} errorText={errorText} offlineText={offlineText}>
        <div className="hb-dgrid hb-ed">
          <div className="hb-side">{habitCard}{spanCard}{idCard}</div>
          <div className="hb-ed-side">{summary}</div>
        </div>
      </StateFrame>
    </>
  )
}

/* ---------- «من هدف»: each outcome by its first open goal ---------- */
function GoalPicker({ selected, busy, onPick, error, offline }: { selected: string | null; busy: string | null; onPick: (ref: string) => void; error?: string; offline: boolean }) {
  const { pageState } = useMock()
  if (pageState === 'empty') {
    return <p className="t-label hb-nogoal" id="hb-goals" tabIndex={-1}>لا أهداف بعد؛ تظهر هنا حين تصل من الخطة. ويمكن اختيار «حرة» الآن.</p>
  }
  return (
    <div className="hb-goals" id="hb-goals" tabIndex={-1}>
      <ul className="hb-goal-list" aria-label="الأهداف">
        {GOAL_CHOICES.map((g) => (
          <li key={g.code}>
            <button type="button" className="hb-goal" aria-pressed={selected === g.goalRef && !!g.goalRef} aria-busy={busy === g.goalRef || undefined} disabled={!g.goalRef || busy !== null || offline} onClick={() => g.goalRef && onPick(g.goalRef)}>
              <span className="hb-goal-t"><Code>{g.code}</Code><span>{g.title}</span></span>
              <span className="t-small">{g.goalRef ? `الهدف: ${g.goalTitle}` : g.note ?? 'لم يبدأ بعد'}</span>
              {busy === g.goalRef ? <span className="spin" aria-hidden="true" /> : selected === g.goalRef && g.goalRef ? <Icon name="check" size="s" /> : null}
            </button>
          </li>
        ))}
      </ul>
      {offline && <Why>الأهداف ومسودتها تحتاج اتصالاً.</Why>}
      {error && <span className="field-err" role="alert"><Icon name="alert" size="xs" />{error}</span>}
    </div>
  )
}

/* ---------- form → habit ---------- */
let created = 0
function toHabit(f: Form, original?: Habit): Habit {
  const kind = f.type === 'yesno' ? 'boolean' : f.type === 'average' ? 'count' : f.type
  const target = f.type === 'abstain' ? 0 : Number(f.target)
  const unit = f.type === 'yesno' || f.type === 'abstain' ? 'مرة' : UNIT_WORD[f.unit]
  const schedule = f.period === 'week' ? `${amount(target, 'مرة')} في الأسبوع` : f.period === 'month' ? `${amount(target, 'مرة')} في الشهر`
    : f.schedule === 'every_day' ? 'كل يوم' : f.schedule === 'weekdays' ? daysWord(f.weekdays) : everyWord(Number(f.everyN))
  const period = f.period
  const base: Habit = original ?? {
    code: `new-${++created}`, title: '', icon: f.type === 'abstain' ? 'leaf' : f.type === 'duration' ? 'clock' : 'star', hue: 'hab', group: f.anchor,
    kind, unit, target, period, schedule, strength: 0, streak: 0, bestStreak: 0, week: '------t', createdIso: TODAY_ISO,
  }
  return {
    ...base,
    title: f.title.trim(), group: f.anchor, kind, unit, target, period, schedule,
    step: kind === 'duration' ? (f.unit === 'hour' ? 1 : 5) : kind === 'count' ? 1 : undefined,
    outcome: f.outcome ?? undefined, goalRef: f.goalRef ?? undefined, identity: f.identity.trim() || undefined,
  }
}

function EditorSkeleton({ desk }: { desk?: boolean }) {
  const card = (
    <Card className="hb-form">
      <Skeleton w={120} h={18} />
      <Skeleton h={44} shape="pill" />
      <Skeleton h={48} shape="field" />
      <Skeleton h={88} shape="card" />
      <Skeleton h={48} shape="field" />
    </Card>
  )
  if (desk) return <div className="hb-dgrid"><div className="hb-side">{card}{card}</div><Skeleton card h={320} shape="card" /></div>
  return <div className="hb-col">{card}{card}</div>
}
