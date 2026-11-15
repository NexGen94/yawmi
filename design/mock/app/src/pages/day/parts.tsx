/* Local components of the «اليوم» group, built from the shared ones and the tokens (04-contract §7.2):
   DaySteps (the steps of a ritual, as tabs), DaySwitch («دقيقة واحدة»), ScoreSlider (a 1–10 scale that
   stays unset until chosen: no thumb, «لم يُحدَّد»), SaveBar (the sticky glass save panel of the board),
   ContextColumn / ContextLine (the cycle, the deep why, the rules, the reminders), OnThisDay. */
import { useId, type ReactNode } from 'react'
import { DAY_CONTEXT, ON_THIS_DAY, OUTCOMES, SETTINGS, TODAY } from '@/data/mock'
import type { IconName } from '@/data/mock'
import { hrefOf } from '@/router/router'
import { Card, CardHeader, Code, Disclosure, cx } from '@/ui'
import { CYCLE_OUTCOMES, ON_THIS_DAY_WEEK } from './mock-extra'

/* ---------- the steps of a ritual ---------- */
export function DaySteps({ steps, current, onSelect, label }: { steps: { title: string; icon: IconName }[]; current: number; onSelect: (i: number) => void; label: string }) {
  return (
    <nav className="dy-steps" aria-label={label}>
      <ol>
        {steps.map((s, i) => (
          <li key={s.title}>
            <button type="button" className={cx('dy-step', i <= current && 'on')} aria-current={i === current ? 'step' : undefined} onClick={() => onSelect(i)}>
              <i aria-hidden="true" />
              <span><span className="sr">{`الخطوة ${i + 1} من ${steps.length}: `}</span>{s.title}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/* ---------- a switch row (toggles a mode of the view, HIG toggles) ---------- */
export function DaySwitch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  const id = useId()
  return (
    <button type="button" role="switch" aria-checked={checked} aria-describedby={`${id}-h`} className="dy-switch" onClick={() => onChange(!checked)}>
      <span className="grow">
        <b>{label}</b>
        <small id={`${id}-h`}>{hint}</small>
      </span>
      <span className="dy-track" aria-hidden="true"><span /></span>
    </button>
  )
}

/* ---------- a 1–10 scale that is honest about being unset (ع5) ---------- */
export function ScoreSlider({ label, value, onChange, low, high }: { label: string; value: number | null; onChange: (v: number | null) => void; low: string; high: string }) {
  const id = useId()
  const unset = value === null
  const pct = unset ? 0 : ((value - 1) / 9) * 100
  return (
    <div className={cx('dy-score', unset && 'unset')}>
      <div className="dy-score-h">
        <label htmlFor={id}>{label}</label>
        {unset ? <span className="t-small">لم يُحدَّد، ولن يُسجَّل</span> : <span className="dy-score-v"><span className="n">{value}</span> من 10</span>}
        {!unset && <button type="button" className="btn quiet sm dy-clear" onClick={() => onChange(null)} aria-label={`مسح: ${label}`}>مسح</button>}
      </div>
      <input
        id={id}
        type="range"
        min={1}
        max={10}
        step={1}
        value={value ?? 5}
        aria-valuetext={unset ? 'لم يُحدَّد' : `${value} من 10`}
        style={{ ['--pct' as string]: `${pct}%` }}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        onPointerDown={(e) => { if (unset) onChange(Number((e.currentTarget as HTMLInputElement).value)) }}
      />
      <div className="dy-ends" aria-hidden="true"><span>{low}</span><span>{high}</span></div>
    </div>
  )
}

/* ---------- the sticky save panel (board: «إغلاق اليوم» over the tab bar) ---------- */
export function SaveBar({ children, line }: { children: ReactNode; line: ReactNode }) {
  return (
    <div className="dy-savebar glass" role="group" aria-label="الحفظ">
      {children}
      <div className="dy-saveline" aria-live="polite">{line}</div>
    </div>
  )
}

/* ---------- the context of the day ---------- */
const outcomeName = (code: string) => OUTCOMES.find((o) => o.code === code)?.title ?? ''

function ContextBlocks({ empty }: { empty?: boolean }) {
  const r = SETTINGS.reminders
  return (
    <>
      <section className="dy-ctx-b" aria-labelledby="ctx-cycle">
        <h3 id="ctx-cycle">هدف الدورة</h3>
        {empty ? <p className="t-label">لا دورة جارية.</p> : (
          <>
            <p className="dy-ctx-line">{`${TODAY.cycle.title} · اليوم ${TODAY.cycle.day} من ${TODAY.cycle.length}`}</p>
            <p className="dy-ctx-goal">{DAY_CONTEXT.cycleGoal}</p>
            <ul className="dy-outs" aria-label="مخرجات الدورة">
              {CYCLE_OUTCOMES.map((c) => <li key={c}><Code>{c}</Code> {outcomeName(c)}</li>)}
            </ul>
          </>
        )}
      </section>
      <section className="dy-ctx-b" aria-labelledby="ctx-why">
        <h3 id="ctx-why">السبب العميق</h3>
        <p className="dy-ph">{DAY_CONTEXT.deepWhy}</p>
      </section>
      <section className="dy-ctx-b" aria-labelledby="ctx-rules">
        <h3 id="ctx-rules">القواعد الدائمة</h3>
        {empty ? (
          <p className="dy-ph">(القواعد الدائمة) · <a href={hrefOf('settings?section=lenses')}>الإعدادات</a></p>
        ) : (
          <ul className="dy-rules" aria-label="العدسات المفعّلة">{DAY_CONTEXT.rules.map((x) => <li key={x}>{x}</li>)}</ul>
        )}
      </section>
      <section className="dy-ctx-b" aria-labelledby="ctx-rem">
        <h3 id="ctx-rem">مواعيد التنبيه</h3>
        {empty ? (
          <p className="dy-ph">(لم تُضبط بعد) · <a href={hrefOf('settings?section=reminders')}>الإعدادات</a></p>
        ) : (
          <ul className="dy-rem" aria-label="مواعيد التنبيه">
            <li><span>الصباح</span><span className="n">{r.morning}</span></li>
            <li><span>المساء</span><span className="n">{r.evening}</span></li>
            <li><span>المراجعة</span><span>{r.review}</span></li>
          </ul>
        )}
      </section>
    </>
  )
}

/** 1440: the side column, as in the real app. */
export function ContextColumn({ empty }: { empty?: boolean }) {
  return (
    <aside aria-label="سياق اليوم" className="dy-ctx">
      <Card>
        <CardHeader icon="target" hue="foc" title="سياق اليوم" sub="الدورة، والسبب، والقواعد، والمواعيد" level={2} />
        <div className="dy-ctx-body"><ContextBlocks empty={empty} /></div>
      </Card>
    </aside>
  )
}

/** 390 and 768: one folded line in the head of the page (02-ia §2.2). */
export function ContextLine({ empty }: { empty?: boolean }) {
  return (
    <div className="dy-ctxline">
      <Disclosure summary="سياق اليوم" note={empty ? 'لا دورة جارية' : `${TODAY.cycle.title} · اليوم ${TODAY.cycle.day} من ${TODAY.cycle.length}`} icon="target">
        <div className="dy-ctx-body"><ContextBlocks empty={empty} /></div>
      </Disclosure>
    </div>
  )
}

/* ---------- «في مثل هذا اليوم»: a week ago and a month ago, word for word ---------- */
export function OnThisDay() {
  const lines = [
    { label: `${ON_THIS_DAY_WEEK.label} · ${ON_THIS_DAY_WEEK.when}`, text: ON_THIS_DAY_WEEK.text },
    { label: ON_THIS_DAY.when.split(' · ').reverse().join(' · '), text: ON_THIS_DAY.text },
  ]
  return (
    <Card as="section" aria-labelledby="otd-h" className="dy-otd">
      <CardHeader icon="cal" hue="bre" title="في مثل هذا اليوم" sub="ما كُتب حينها، كما هو" id="otd-h" />
      <ul>
        {lines.map((l) => (
          <li key={l.label}>
            <span className="dy-otd-when">{l.label}</span>
            <q>{l.text}</q>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function outcomeLabel(code: string) {
  return code ? `${code} · ${outcomeName(code)}` : 'بلا مخرج'
}
