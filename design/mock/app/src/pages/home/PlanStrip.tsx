/* «خطة اليوم»: شريط صغير على الرئيسية، مستلهم من نظرة اليوم الهادئة في مخطّطات اليوم: كم دقيقة خُطّط لها
   مقابل ما هو متاح، ومقياس حِمل لطيف. فوق 100% لا تحذير ولا لوم: لون دافئ وجملة تقترح نقل بند إلى الغد.
   المخطَّط = ما بقي من هدف التركيز + تقدير مهام اليوم المفتوحة + المتأخرة. المتاح رقم ثابت في العينة
   (الوقت الفارغ بعد الارتباطات). الشريط كله رابط إلى صفحة اليوم. */
import { useMemo } from 'react'
import { FOCUS_TODAY } from '@/data/mock'
import { overdueTasks, todayTasks, useAllTasks } from '@/data/tasks'
import { useMock } from '@/mock/state'
import { Card, CardHeader, Icon, RollingNumber, minutesWord } from '@/ui'

/** the free minutes of the sample day, after the fixed commitments (mock: one number) */
export const AVAILABLE_MINUTES = 240

type Level = 'ease' | 'balanced' | 'over'
const LEVEL: Record<Level, { word: string; line: string }> = {
  ease: { word: 'الحِمل مريح', line: 'يبقى متّسع للراحة ولما يطرأ.' },
  balanced: { word: 'الحِمل متوازن', line: 'الخطة تملأ اليوم دون ازدحام.' },
  over: { word: 'الخطة أكبر قليلاً من الوقت المتاح', line: 'يمكن نقل بند إلى الغد ليبقى اليوم خفيفاً.' },
}

export function usePlan() {
  const { time } = useMock()
  const tasks = useAllTasks()
  return useMemo(() => {
    const f = FOCUS_TODAY[time]
    const focus = Math.max(0, f.target - f.minutes)
    const open = todayTasks(tasks).reduce((s, t) => s + (t.estimateMin ?? 0), 0)
    const late = overdueTasks(tasks).reduce((s, t) => s + (t.estimateMin ?? 0), 0)
    const planned = focus + open + late
    const pct = Math.round((planned / AVAILABLE_MINUTES) * 100)
    const level: Level = pct > 100 ? 'over' : pct >= 75 ? 'balanced' : 'ease'
    return { focus, open, late, planned, pct, level }
  }, [time, tasks])
}

export function PlanStrip() {
  const p = usePlan()
  const { word, line } = LEVEL[p.level]
  // the bar stretches past 100% so an over-full day shows its extra, with a mark where «available» ends
  const span = Math.max(100, p.pct)
  const base = (Math.min(p.pct, 100) / span) * 100
  const extra = p.pct > 100 ? ((p.pct - 100) / span) * 100 : 0
  const mark = (100 / span) * 100
  const parts = [
    p.focus ? `تركيز ${p.focus} د` : null,
    p.open ? `مهام اليوم ${p.open} د` : null,
    p.late ? `مهام سابقة ${p.late} د` : null,
  ].filter(Boolean).join(' · ')
  const spoken = `خطة اليوم: ${minutesWord(p.planned)} مخطّطة من ${minutesWord(AVAILABLE_MINUTES)} متاحة، ${p.pct}%. ${word}. ${line}`
  return (
    <Card to="day" className="plan-strip" aria-label={`${spoken} يفتح صفحة اليوم.`}>
      <CardHeader title="خطة اليوم" sub={parts || 'لا بنود مخطّطة بعد'} icon="cal" hue="foc" chevron level={2} />
      <div className="plan-body" aria-hidden="true">
        <p className="plan-fig">
          <b className="n"><RollingNumber to={p.planned} mode="count" trigger="view" duration={0.9} /></b>
          <span> د مخطّطة من {AVAILABLE_MINUTES} متاحة</span>
        </p>
        <div className="plan-track" data-level={p.level}>
          <span className="plan-fill" style={{ inlineSize: `${base}%` }} />
          {extra > 0 && <span className="plan-extra" style={{ inlineSize: `${extra}%`, insetInlineStart: `${base}%` }} />}
          {extra > 0 && <span className="plan-mark" style={{ insetInlineStart: `${mark}%` }} />}
        </div>
        <p className="plan-line" data-level={p.level}>
          <Icon name={p.level === 'over' ? 'info' : 'check'} size="xs" />
          <b>{word}</b><span>{line}</span>
        </p>
      </div>
      <span role="meter" className="sr" aria-label="حِمل اليوم" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(p.pct, 100)} aria-valuetext={spoken} />
    </Card>
  )
}
