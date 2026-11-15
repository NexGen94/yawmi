/* «الأنماط» and the extended «آخر الفترات» (Task 5, N2), both read from the live log.
   - الأنماط: a period switch 7 أيام · 30 يوماً · الدورة → one big figure (the completion rate, or for an
     abstain habit the clean days and the slips, never a completion rate), the done and due days, the
     change from the window before (LTR-isolated «+4»), the counts of the window (منجزة · متخطاة ·
     إجازة · فائتة), then the seven weekdays as pill bars with «أقوى يوم … وأضعفه …».
   - آخر الفترات: a switch أيام · أسابيع · أشهر; a count or duration habit shows the AVERAGE VALUE with a
     dashed target line, a yes/no or abstain habit the % of each period; a weekly habit keeps weeks and
     months (sessions per week against its weekly target). Time runs right (oldest) to left (now). */
import { useState } from 'react'
import { WEEKDAYS } from '@/ui/words'
import type { Habit, HabitToday } from '@/data/mock'
import { weekdayRates, type HabitsState, type RateRange } from '@/data/habits'
import { Card, CardHeader, PillBars, Segmented, StatNumber, Stats, countWord, unitAfter } from '@/ui'
import { periodSeries, weeksReached, windowStats, type PeriodView } from './detail-model'
import { stateWord } from './detail-log'

const RANGES: { id: string; label: string; range: RateRange; before: string }[] = [
  { id: '7', label: '7 أيام', range: 7, before: 'عن الأيام السبعة السابقة' },
  { id: '30', label: '30 يوماً', range: 30, before: 'عن الثلاثين السابقة' },
  { id: 'cycle', label: 'الدورة', range: 'cycle', before: '' },
]
const WD_SHORT = WEEKDAYS.map((w) => w.replace(/^ال/, ''))

export function PatternsCard({ h, t, s }: { h: Habit; t: HabitToday | undefined; s: HabitsState }) {
  const [id, setId] = useState('7')
  const r = RANGES.find((x) => x.id === id)!
  const w = windowStats(h, r.range, s, t)
  const abstain = h.kind === 'abstain'
  const weekly = h.period !== 'day'
  const wk = weeksReached(h, r.range, s, t)
  const wd = weekdayRates(h, s)
  const known = wd.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v != null)
  const best = known.length ? known.reduce((a, b) => (b.v > a.v ? b : a)) : null
  const worst = known.length ? known.reduce((a, b) => (b.v < a.v ? b : a)) : null
  const wdLine = best && worst && best.v !== worst.v ? `أقوى يوم ${WEEKDAYS[best.i]}، وأضعفه ${WEEKDAYS[worst.i]}` : 'لا فرق بين أيام الأسبوع بعد.'
  const counts = abstain
    ? [['done', w.counts.done], ['slip', w.counts.slip], ['vacation', w.counts.vacation]] as const
    : [['done', w.counts.done], ['partial', w.counts.partial], ['skipped', w.counts.skipped], ['vacation', w.counts.vacation], ['missed', w.counts.missed]] as const
  const countsLine = counts.filter(([k, n]) => n > 0 || k === 'done' || k === 'missed' || k === 'slip').map(([k, n]) => `${stateWord(h, k)} ${n}`).join(' · ')
  return (
    <Card hue={h.hue} className="hb-pat" aria-labelledby="hb-pat-h">
      <div className="hb-ov-top">
        <h2 id="hb-pat-h" className="hb-h">الأنماط</h2>
        <Segmented label="مدة الأنماط" layout="fit" value={id} onChange={setId} options={RANGES.map(({ id: i, label }) => ({ id: i, label }))} />
      </div>
      {abstain ? (
        <Stats cols={2}>
          <StatNumber value={w.counts.done} animate={false} label="الأيام النظيفة" hue={h.hue} />
          <StatNumber value={w.counts.slip} animate={false} label="الانزلاقات" hue="late" />
        </Stats>
      ) : weekly ? (
        // a week-judged habit: the headline is the weeks reached; the day-based rate stays, labelled
        <div className="hb-pat-fig">
          <StatNumber value={wk.reached} animate={false} label="أسابيع محققة" hue={h.hue} align="start" size="xl" />
          <div className="hb-pat-side">
            <p className="t-label">{`${wk.reached} من ${countWord(wk.weeks, 'أسبوع')} · الحالي جارٍ`}</p>
            {w.pct != null && <p className="t-small">{`الأيام المسجّلة ${w.pct}% · ${w.done} من ${countWord(w.due, 'يوم')}`}</p>}
          </div>
        </div>
      ) : (
        <div className="hb-pat-fig">
          {w.pct == null
            ? <p className="t-label">لا أيام مجدولة في هذه المدة بعد.</p>
            : <StatNumber value={w.pct} unit="%" animate={false} label="معدل الإنجاز" hue={h.hue} align="start" size="xl" />}
          {w.pct != null && <div className="hb-pat-side">
            <p className="t-label">{`${w.done} من ${countWord(w.due, 'يوم')}`}</p>
            {w.delta != null && (
              <p className="t-small">
                <span className="ltr n hb-delta">{w.delta > 0 ? `+${w.delta}` : w.delta === 0 ? '±0' : `${w.delta}`}</span> {r.before}
              </p>
            )}
            {r.range === 'cycle' && <p className="t-small">أول دورة، فلا دورة قبلها للمقارنة.</p>}
          </div>}
        </div>
      )}
      <p className="t-label hb-pat-counts">{countsLine}</p>
      <h3 className="hb-sub">أيام الأسبوع</h3>
      <div className="hb-wd">
        <PillBars
          values={wd.map((v) => (v == null ? null : v / 20))}
          labels={WD_SHORT}
          hue={h.hue}
          max={5}
          unit={18}
          spoken={`نسبة ${abstain ? 'الأيام النظيفة' : 'الإنجاز'} في كل يوم من الأسبوع، من الأحد: ${wd.map((v, i) => `${WEEKDAYS[i]}: ${v == null ? 'بلا أيام' : `${v}%`}`).join('، ')}. ${wdLine}`}
        />
      </div>
      <p className="t-small">{wdLine}{best && worst && best.v !== worst.v ? '.' : ''} من كل السجل.</p>
    </Card>
  )
}

/* ---------- آخر الفترات ---------- */
export function PeriodsCard({ h, t, s }: { h: Habit; t: HabitToday | undefined; s: HabitsState }) {
  const weekly = h.period !== 'day'
  const views: { id: PeriodView; label: string }[] = weekly
    ? [{ id: 'weeks', label: 'أسابيع' }, { id: 'months', label: 'أشهر' }]
    : [{ id: 'days', label: 'أيام' }, { id: 'weeks', label: 'أسابيع' }, { id: 'months', label: 'أشهر' }]
  const [view, setView] = useState<PeriodView>(weekly ? 'weeks' : 'days')
  const ser = periodSeries(h, view, s, t)
  const valuedUnit = ser.unit !== '%'
  // the scale: the target sits at 4 of 5 steps, so a day above it still fits
  const top = valuedUnit ? Math.max((ser.target ?? 1) * 1.25, ...ser.values.map((v) => v ?? 0), 1) : 100
  const STEP = 26 // px per fifth of the scale (PillBars' unit)
  const targetPx = ser.target != null ? (ser.target / top) * 5 * STEP : null
  const title = view === 'days' ? `آخر ${countWord(8, 'يوم')}` : view === 'weeks' ? `آخر ${countWord(8, 'أسبوع')}` : 'آخر الأشهر'
  const fmt = (v: number) => (valuedUnit ? `${v} ${unitAfter(v, ser.unit)}` : `${v}%`)
  const sub = valuedUnit
    ? (weekly ? 'الجلسات في كل فترة · الأقدم يميناً' : 'متوسط القيمة في كل فترة · الأقدم يميناً')
    : `نسبة ${h.kind === 'abstain' ? 'الأيام النظيفة' : 'الإنجاز'} في كل فترة · الأقدم يميناً`
  const spoken = `${title}، من الأقدم: ${ser.values.map((v, i) => `${ser.labels[i]}: ${v == null ? 'لا بيانات' : fmt(v)}`).join('، ')}${ser.target != null ? `. الهدف ${fmt(ser.target)} ${ser.per}` : ''}.`
  return (
    <Card hue={h.hue} className="hb-per" aria-labelledby="hb-per-h">
      <div className="hb-ov-top">
        <CardHeader title={title} sub={sub} level={2} id="hb-per-h" />
        <Segmented label="مدة الفترات" layout="fit" value={view} onChange={(v) => setView(v as PeriodView)} options={views} />
      </div>
      {ser.avg != null && valuedUnit && (
        <p className="t-label hb-per-avg">
          المتوسط <b className="n">{ser.avg}</b> {unitAfter(ser.avg, ser.unit)} {ser.per}
          {ser.target != null && <> · الهدف <b className="n">{ser.target}</b></>}
        </p>
      )}
      <div className="hb-tl" style={targetPx != null ? { ['--tl' as string]: `${targetPx}px` } : undefined}>
        <PillBars values={ser.values.map((v) => (v == null ? null : Math.min(5, (v / top) * 5)))} labels={ser.labels} hue={h.hue} max={5} unit={STEP} spoken={spoken} />
        {targetPx != null && <span className="hb-tl-line" aria-hidden="true"><span>الهدف {ser.target}</span></span>}
      </div>
    </Card>
  )
}
