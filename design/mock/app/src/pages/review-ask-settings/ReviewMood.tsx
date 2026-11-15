/* المراجعة · المزاج (web MoodTab, feature 19), in the language of the owner's mood screens and the
   board: «7 أيام / 30 يوماً» as the segmented control, the week as pill bars, the month as a calendar
   of the faces' colours read with the day names (ع16), three numbers, the mood on a habit's days
   against the other days («للوعي الذاتي», a description and never a cause), and the year. */
import { useState } from 'react'
import { MOOD_30, MOOD_AVG, MOOD_WEEK, WEEK_DAYS } from '@/data/mock'
import { useDay } from '@/mock/day'
import { useLayout } from '@/mock/layout'
import { useStore } from '@/data/store'
import { Button, Card, CardHeader, PillBars, Segmented, Skeleton, StatNumber, StateFrame, Stats } from '@/ui'
import { MoodCompare, MoodLegend, MoodMonth, MoodYear } from './mood-charts'
import { MOOD_BY_HABIT, MOOD_DAYS } from './mock-extra'

function MoodMain() {
  const [range, setRange] = useState<'7' | '30'>('7')
  const mood = useStore((s) => s.moodToday)
  const week = [...MOOD_WEEK.slice(0, 6), mood]
  const logged30 = MOOD_30.filter((v) => v > 0).length
  return (
    <Card hue="moo" aria-labelledby="mo-h">
      <CardHeader className="rv-wrap" id="mo-h" icon="smile" hue="moo" title="المزاج" sub={`المتوسط ${MOOD_AVG} من 5 · للوعي الذاتي`} level={2}
        end={<Segmented label="المدى" layout="fit" value={range} onChange={(id) => setRange(id as '7' | '30')} options={[{ id: '7', label: '7 أيام' }, { id: '30', label: '30 يوماً' }]} />} />
      {range === '7' ? (
        <div className="mo-week">
          <PillBars values={week} labels={WEEK_DAYS.map((d) => d.short)} spoken={`المزاج في الأيام السبعة الأخيرة: ${week.map((v, i) => `${WEEK_DAYS[i].short} ${v ?? 'لم يُسجَّل'}`).join('، ')}`} />
        </div>
      ) : (
        <MoodMonth days={MOOD_DAYS} />
      )}
      <Stats cols={3}>
        <StatNumber value={MOOD_AVG} decimals={1} unit=" من 5" label="المتوسط" hue="moo" />
        <StatNumber value={range === '7' ? week.filter((v) => v != null).length : logged30} unit={range === '7' ? ' من 7' : ' من 30'} label="أيام مسجّلة" hue="moo" />
        <StatNumber value={(range === '7' ? week : MOOD_30).filter((v) => v === 5).length} label="أيام «رائع»" hue="moo" />
      </Stats>
    </Card>
  )
}

function TodaySlot() {
  const mood = useStore((s) => s.moodToday)
  const day = useDay()
  if (mood != null) return null
  return (
    <Card className="rv-today">
      <CardHeader className="rv-wrap" icon="smile" hue="moo" title="مزاج اليوم لم يُسجَّل" sub={`${day.clockLong} · يُسجَّل مع يومية المساء أو قبلها`} level={2}
        end={<Button variant="primary" size="m" icon="smile" to="day/evening">تسجيل المزاج</Button>} />
    </Card>
  )
}

function Compare() {
  return (
    <Card aria-labelledby="mo-c-h">
      <CardHeader id="mo-c-h" icon="layers" hue="hab" title="ترابط الأنشطة بالمزاج" sub="متوسط المزاج في أيام إنجاز العادة وفي بقية الأيام" level={2} />
      <MoodCompare rows={MOOD_BY_HABIT} />
      <p className="t-small rv-note">وصف لما سُجّل، لا تفسير لأسبابه · للوعي الذاتي. يظهر السطر حين يكون في كل جهة خمسة أيام فأكثر.</p>
    </Card>
  )
}

function Year() {
  const byIso = new Map(MOOD_DAYS.filter((d) => d.mood > 0).map((d) => [d.iso, d.mood]))
  return (
    <Card aria-labelledby="mo-y-h">
      <CardHeader id="mo-y-h" icon="grid" hue="moo" title="شبكة 2026" sub="كل يوم نقطة بلون وجهه، والأشهر قبل أول تسجيل باهتة" level={2} />
      <MoodYear year={2026} byIso={byIso} />
      <MoodLegend />
    </Card>
  )
}

export default function ReviewMood() {
  const layout = useLayout()
  const empty = {
    icon: 'smile' as const,
    hue: 'moo' as const,
    title: 'لا مزاج مسجَّل بعد',
    text: 'يظهر هنا مزاج الأيام وأسابيعه وأشهره، من أول يوم يُسجَّل.',
    action: <Button variant="primary" icon="moon" to="day/evening">إغلاق اليوم</Button>,
  }
  const skel = (
    <div className={layout === 'desk' ? 'rv-grid' : 'rv-col'}>
      <Skeleton card h={360} style={{ borderRadius: 26 }} />
      <Skeleton card h={260} style={{ borderRadius: 26 }} />
    </div>
  )
  const props = { skeleton: skel, empty, errorText: 'تعذّر تحديث المزاج الآن. هذه آخر نسخة محفوظة.', offlineText: 'المزاج من هذا الجهاز. ما سُجّل بلا اتصال يُرسل عند عودته.' }
  if (layout === 'desk') {
    return (
      <StateFrame {...props}>
        <div className="rv-grid">
          <div className="rv-col"><TodaySlot /><MoodMain /><Compare /></div>
          <div className="rv-col"><Year /></div>
        </div>
      </StateFrame>
    )
  }
  return (
    <StateFrame {...props}>
      <div className="rv-col">
        <TodaySlot />
        <MoodMain />
        {layout === 'tablet' ? <div className="rv-two"><Compare /><Year /></div> : <><Compare /><Year /></>}
      </div>
    </StateFrame>
  )
}
