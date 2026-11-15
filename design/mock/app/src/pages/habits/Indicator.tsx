/* المؤشر وحواره (design 9.3 of the app): what a habit measures, against what, over which period, how
   it is drawn, and its reminders. The card shows one figure drawn as a ring, a bar, the number alone
   or a sparkline; with nothing to measure it says so with a dash and the reason, never 0%.
   The layer: a dialog on 768/1440, a bottom sheet on 390. ONE save covers the indicator and its
   reminders (01-discovery ع19: two saves and a footer over the content). */
import { useState, type ReactNode } from 'react'
import type { Habit, HabitToday } from '@/data/mock'
import { WEEK_PROGRESS } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { actions } from '@/data/store'
import {
  BottomSheet, Button, Card, CardHeader, Chip, Chips, Dialog, Disclosure, Icon, Ring, SegBar, Segmented, Sparkline,
  TextField, Why,
} from '@/ui'
import { extraOf, hbActions, indicatorOf, useHb, type Display, type IndPeriod, type IndicatorConfig, type Measure } from './hb-store'
import { amount, clock, daysWord, TIMES, WEEKDAY_FULL } from './hb-format'
import type { Reminder } from './mock-extra'

const MEASURES: { id: Measure; label: string }[] = [
  { id: 'completion', label: 'نسبة الإنجاز' },
  { id: 'total', label: 'المجموع' },
  { id: 'avg_7d', label: 'متوسط 7 أيام' },
  { id: 'avg_30d', label: 'متوسط 30 يوماً' },
  { id: 'strength', label: 'درجة القوة' },
]
const PERIODS: { id: IndPeriod; label: string }[] = [
  { id: 'day', label: 'اليوم' },
  { id: 'week', label: 'الأسبوع' },
  { id: 'month', label: 'الشهر' },
  { id: 'cycle', label: 'الدورة' },
  { id: 'all', label: 'الكل' },
]
const DISPLAYS: { id: Display; label: string }[] = [
  { id: 'ring', label: 'حلقة' },
  { id: 'bar', label: 'شريط' },
  { id: 'number', label: 'رقم' },
  { id: 'sparkline', label: 'خط بياني' },
]
const PERIOD_IN: Record<IndPeriod, string> = { day: 'اليوم', week: 'هذا الأسبوع', month: 'هذا الشهر', cycle: 'هذه الدورة', all: 'منذ البداية' }
const MAX_REMINDERS = 3

export interface IndicatorView {
  /** 0–100 for a ring or a bar; null when there is no ratio */
  ratio: number | null
  text: string
  /** what the figure measures, said once */
  what: string
  reason?: string
  series?: number[]
}

const unitWord = (h: Habit) => (h.kind === 'boolean' || h.kind === 'abstain' ? 'يوم' : h.unit)

export function indicatorView(h: Habit, t: HabitToday, c: IndicatorConfig): IndicatorView {
  const x = extraOf(h.code)
  const done = t.state === 'done' || t.state === 'pending'
  const series = x.last8.length > 1 ? x.last8 : undefined
  const nothing = x.total === 0 && !done && t.value === 0
  if (nothing && c.measure !== 'strength') return { ratio: null, text: '—', what: MEASURES.find((m) => m.id === c.measure)!.label, reason: 'لا تسجيل بعد، فلا رقم يُحسب. يظهر مع أول تسجيل.' }
  const ones = h.week.split('').filter((ch) => ch === '1').length + (done ? 1 : 0)
  const perDay = h.kind === 'boolean' || h.kind === 'abstain' ? 1 : h.period === 'week' ? 1 : h.target
  const withTarget = (n: number, text: string, what: string): IndicatorView => ({
    ratio: c.target ? Math.min(100, Math.round((n / c.target) * 100)) : null,
    text: c.target ? `${text} من ${c.target}` : text,
    what,
    reason: c.target ? undefined : 'بلا مستهدف، فيُعرض الرقم وحده.',
    series,
  })
  switch (c.measure) {
    case 'completion': {
      let pct: number
      let what = 'نسبة إنجاز اليوم'
      if (h.kind === 'abstain') { pct = t.slipped ? 0 : 100; what = 'يوم نظيف اليوم' }
      else if (h.period === 'week') { pct = Math.round((((WEEK_PROGRESS[h.code] ?? 0) + (done ? 1 : 0)) / h.target) * 100); what = 'نسبة إنجاز الأسبوع' }
      else if (h.kind === 'boolean') pct = done ? 100 : 0
      else pct = Math.min(100, Math.round(((done ? Math.max(t.value, h.target) : t.value) / h.target) * 100))
      return { ratio: pct, text: `${pct}%`, what, series }
    }
    case 'total': {
      const n = c.period === 'day' ? (h.kind === 'boolean' ? (done ? 1 : 0) : t.value)
        : c.period === 'week' ? ones * perDay
        : c.period === 'month' ? Math.round(x.total * 0.85)
        : x.total
      return withTarget(n, amount(n, unitWord(h)), `المجموع ${PERIOD_IN[c.period]}`)
    }
    case 'avg_7d':
    case 'avg_30d': {
      const base = (ones * perDay) / 7
      const v = Math.round((c.measure === 'avg_7d' ? base : base * 0.93) * 10) / 10
      return withTarget(v, `${v} ${h.kind === 'boolean' ? 'يومياً' : `${amount(v, h.unit).replace(/^[\d.]+ /, '')} يومياً`}`, c.measure === 'avg_7d' ? 'متوسط آخر 7 أيام' : 'متوسط آخر 30 يوماً')
    }
    case 'strength':
      return { ratio: h.strength, text: `${h.strength}%`, what: 'درجة القوة · تقدير', series }
  }
}

/** The indicator card: one figure, drawn as chosen, with what it measures and the way to change it. */
export function IndicatorCard({ h, t, onCustomize }: { h: Habit; t: HabitToday; onCustomize: () => void }) {
  const hbs = useHb((s) => s)
  const cfg = indicatorOf(h, hbs)
  const v = indicatorView(h, t, cfg.config)
  const shape = cfg.config.display === 'sparkline' && !v.series ? 'number' : cfg.config.display
  const drawn = (shape === 'ring' || shape === 'bar') && v.ratio === null ? 'number' : shape
  const spoken = `المؤشر: ${v.what}، ${v.text}`
  let figure: ReactNode
  if (drawn === 'ring') {
    figure = (
      <div className="hb-ind-ring" role="img" aria-label={spoken}>
        <Ring value={v.ratio} hue={h.hue} size={120}><span className="n">{v.text.length <= 5 ? v.text : `${v.ratio}%`}</span></Ring>
        {v.text.length > 5 && <p className="hb-ind-text">{v.text}</p>}
      </div>
    )
  } else if (drawn === 'bar') {
    figure = (
      <div className="hb-ind-bar">
        <p className="hb-ind-big"><span className="n">{v.text}</span></p>
        <SegBar value={v.ratio ?? 0} hue={h.hue} icon="target" spoken={spoken} inset />
      </div>
    )
  } else if (drawn === 'sparkline' && v.series) {
    figure = (
      <div className={`hb-ind-spark t-${h.hue}`}>
        <p className="hb-ind-big"><span className="n">{v.text}</span></p>
        <div role="img" aria-label={`${spoken}. خط آخر 8 فترات، الأقدم يميناً`}><Sparkline values={v.series} width={240} height={64} /></div>
        <p className="t-small hb-axis" aria-hidden="true"><span>الأقدم</span><span>الأحدث</span></p>
      </div>
    )
  } else {
    figure = v.ratio === null && v.text === '—'
      ? <p className="hb-ind-dash" role="img" aria-label={`${spoken}. ${v.reason ?? ''}`}><span className="n" aria-hidden="true">—</span></p>
      : <div className="hb-ind-num"><span className="n">{v.text}</span></div>
  }
  return (
    <Card hue={h.hue} className="hb-ind" aria-labelledby="hb-ind-h">
      <CardHeader icon="target" hue={h.hue} title="المؤشر" sub={v.what} level={2} id="hb-ind-h" />
      {figure}
      {v.reason && <p className="t-small">{v.reason}</p>}
      <Button variant="tonal" icon="bell" onClick={onCustomize} wide>تخصيص وإضافة تذكير</Button>
    </Card>
  )
}

/* ---------- the layer ---------- */
export function IndicatorLayer({ h, open, onOpenChange }: { h: Habit; open: boolean; onOpenChange: (o: boolean) => void }) {
  const layout = useLayout()
  const body = open ? <IndicatorForm key={h.code} h={h} onDone={() => onOpenChange(false)} /> : null
  const title = 'تخصيص المؤشر'
  const description = `${h.title}: ما يُقاس، وكيف يُرسم، والتذكيرات.`
  if (layout === 'phone') {
    return <BottomSheet open={open} onOpenChange={onOpenChange} title={title} description={description}>{body}</BottomSheet>
  }
  return <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}>{body}</Dialog>
}

function IndicatorForm({ h, onDone }: { h: Habit; onDone: () => void }) {
  const { pageState } = useMock()
  const offline = pageState === 'offline'
  const { config, stored } = indicatorOf(h)
  const [measure, setMeasure] = useState<Measure>(config.measure)
  const [period, setPeriod] = useState<IndPeriod>(config.period)
  const [display, setDisplay] = useState<Display>(config.display)
  const [targetText, setTargetText] = useState(config.target == null ? '' : String(config.target))
  const [reminders, setReminders] = useState<Reminder[]>(() => extraOf(h.code).reminders.map((r) => ({ ...r, days: [...r.days] })))
  const [tried, setTried] = useState(false)
  const [failed, setFailed] = useState(false)
  const wantsTarget = measure === 'total' || measure === 'avg_7d' || measure === 'avg_30d'

  const targetError = (() => {
    if (!wantsTarget || targetText.trim() === '') return undefined
    const n = Number(targetText.trim())
    return Number.isFinite(n) && n > 0 && n <= 100000 ? undefined : 'المستهدف عدد موجب، أو يُترك فارغاً.'
  })()
  const dayErrors = reminders.map((r) => (r.days.length === 0 ? 'يوم واحد على الأقل.' : undefined))
  const invalid = !!targetError || dayErrors.some(Boolean)

  const save = () => {
    setTried(true)
    if (invalid) return
    if (pageState === 'error') { setFailed(true); return }
    hbActions.saveIndicator(h.code, { measure, period: measure === 'total' ? period : h.period, display, target: wantsTarget && targetText.trim() ? Number(targetText) : null }, reminders)
    actions.toast('حُفظ المؤشر والتذكيرات')
    onDone()
  }
  const reset = () => {
    hbActions.resetIndicator(h.code)
    actions.toast('أُعيد المؤشر إلى الافتراض: نسبة الإنجاز في حلقة')
    onDone()
  }
  const setRem = (i: number, r: Reminder) => setReminders((rs) => rs.map((x, j) => (j === i ? r : x)))

  return (
    <div className="hb-indf">
      <fieldset className="hb-fs">
        <legend className="field-l">القياس</legend>
        <Segmented label="القياس" layout="wrap" value={measure} onChange={(v) => setMeasure(v as Measure)} options={MEASURES} />
      </fieldset>
      {measure === 'total' && (
        <fieldset className="hb-fs">
          <legend className="field-l">الفترة</legend>
          <Segmented label="الفترة" layout="wrap" value={period} onChange={(v) => setPeriod(v as IndPeriod)} options={PERIODS} />
        </fieldset>
      )}
      {wantsTarget && (
        <TextField label="المستهدف" inputMode="decimal" dir="ltr" value={targetText} onChange={(e) => setTargetText(e.target.value)} hint="اختياري. به تُرسم الحلقة والشريط نسبةً منه." error={tried ? targetError : undefined} />
      )}
      <fieldset className="hb-fs">
        <legend className="field-l">العرض</legend>
        <Segmented label="العرض" layout="wrap" value={display} onChange={(v) => setDisplay(v as Display)} options={DISPLAYS} />
      </fieldset>

      <section className="hb-rems" aria-labelledby="hb-rems-h">
        <h3 id="hb-rems-h" className="field-l">التذكيرات</h3>
        {reminders.length === 0 && <p className="t-small">لا تذكيرات بعد.</p>}
        {reminders.map((r, i) => (
          <ReminderEditor key={i} n={i + 1} r={r} onChange={(x) => setRem(i, x)} onRemove={() => setReminders((rs) => rs.filter((_, j) => j !== i))} error={tried ? dayErrors[i] : undefined} />
        ))}
        <Button variant="tonal" icon="plus" size="m" disabled={reminders.length >= MAX_REMINDERS} onClick={() => setReminders((rs) => [...rs, { time: '20:00', days: [0, 1, 2, 3, 4, 5, 6] }])}>إضافة تذكير</Button>
        {reminders.length >= MAX_REMINDERS && <Why>ثلاثة تذكيرات على الأكثر.</Why>}
      </section>

      {failed && <p className="field-err" role="alert"><Icon name="alert" size="xs" />تعذّر الحفظ الآن، والاختيارات باقية كما هي. يمكن الحفظ ثانية.</p>}
      <div className="hb-indf-acts">
        <Button variant="primary" icon="check" onClick={save} disabled={offline}>حفظ المؤشر</Button>
        <Button variant="tonal" onClick={reset} disabled={offline || !stored}>إعادة إلى الافتراض</Button>
        <Button variant="quiet" onClick={onDone}>إلغاء</Button>
      </div>
      {offline ? <Why>الحفظ يحتاج اتصالاً، ولم يتغيّر شيء مما هو محفوظ.</Why> : !stored && <Why>«إعادة إلى الافتراض» تعمل بعد أول حفظ.</Why>}
    </div>
  )
}

/** One reminder: its time (a choice, not typing) and its days, folded. */
export function ReminderEditor({ n, r, onChange, onRemove, error }: { n: number; r: Reminder; onChange: (r: Reminder) => void; onRemove: () => void; error?: string }) {
  const id = `hb-rem-${n}`
  return (
    <div className="hb-rem">
      <div className="hb-rem-row">
        <div className="grow">
          <label className="field-l" htmlFor={id}>{`وقت التذكير ${n}`}</label>
          <select id={id} className="field hb-select" value={r.time} onChange={(e) => onChange({ ...r, time: e.target.value })}>
            {(TIMES.includes(r.time) ? TIMES : [r.time, ...TIMES]).map((t) => <option key={t} value={t}>{clock(t)}</option>)}
          </select>
        </div>
        <Button variant="quiet" onClick={onRemove} aria-label={`حذف التذكير ${n}`}>حذف</Button>
      </div>
      <Disclosure summary={`الأيام: ${daysWord(r.days)}`}>
        <Chips label={`أيام التذكير ${n}`}>
          {WEEKDAY_FULL.map((d, i) => (
            <Chip key={d} on={r.days.includes(i)} onClick={() => onChange({ ...r, days: r.days.includes(i) ? r.days.filter((x) => x !== i) : [...r.days, i].sort() })}>{d}</Chip>
          ))}
        </Chips>
      </Disclosure>
      {error && <p className="field-err" role="alert"><Icon name="alert" size="xs" />{error}</p>}
    </div>
  )
}
