/* Local components of the «اليوم» group, built from the shared ones and the tokens (04-contract §7.2):
   DaySteps (the steps of a ritual, as tabs), ScoreSlider (the shared Slider as a 1–10 scale that
   stays unset until chosen: no thumb, «لم يُحدَّد»), SaveBar (the sticky glass save panel of the board),
   ContextColumn / ContextLine (the cycle, the deep why, the rules, the reminders), OnThisDay. */
import { withHijri } from '@/lib/hijri'
import type { ReactNode } from 'react'
import { DAY_CONTEXT, ON_THIS_DAY, OUTCOMES, SETTINGS, TODAY } from '@/data/mock'
import type { IconName } from '@/data/mock'
import { hrefOf } from '@/router/router'
import { Card, CardHeader, Code, Disclosure, SaveDock, Slider, cx } from '@/ui'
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

/* ---------- a 1–10 scale that is honest about being unset (ع5): the shared Slider ---------- */
export function ScoreSlider({ label, value, onChange, low, high }: { label: string; value: number | null; onChange: (v: number | null) => void; low: string; high: string }) {
  return (
    <Slider
      label={label} value={value} min={1} max={10} hue="bre"
      valueText={(v) => `${v} من 10`}
      display={<><span className="n dy-score-n">{value}</span> من 10</>}
      unsetText="لم يُحدَّد، ولن يُسجَّل"
      onClear={() => onChange(null)}
      onChange={(v) => onChange(v)}
      ends={[low, high]}
    />
  )
}

/* ---------- the sticky save panel (board: «إغلاق اليوم» over the tab bar) ---------- */
export function SaveBar({ children, line }: { children: ReactNode; line: ReactNode }) {
  return (
    // the shared sticky save dock (src/ui SaveDock); dy-savebar only lays it out in a row on a desk
    <SaveDock label="الحفظ" line={line} className="dy-savebar">{children}</SaveDock>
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
            <ul className="dy-outs" aria-label="أهداف كبيرة الدورة">
              {CYCLE_OUTCOMES.map((c) => <li key={c}><Code>{c}</Code></li>)}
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
        {/* the folded line is not a heading: an h2 for the screen reader keeps the h3s under one (B2) */}
        <div className="dy-ctx-body"><h2 className="sr">سياق اليوم</h2><ContextBlocks empty={empty} /></div>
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
            <span className="dy-otd-when">{withHijri(l.label)}</span>
            <q>{l.text}</q>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function outcomeLabel(code: string) {
  return code ? outcomeName(code) : 'بلا هدف كبير'
}
