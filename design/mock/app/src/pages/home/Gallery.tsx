/* «ورقة العناصر» (#gallery): every shared component with mock data, as in the board's element sheet.
   Phase 5 agents open it to see a component before using it. Not a page of the app. */
import { withHijri } from '@/lib/hijri'
import { useState } from 'react'
import {
  BREATH_METHODS, FOCUS_DEPTH, HABIT_SHORT, HABIT_TODAY, HABITS, MOOD_WEEK, NOVEMBER_MARKS, OUTCOMES, WEEK_COMPLETION, WEEK_DAYS, habitHistory,
} from '@/data/mock'
import { bestStreakOf, streakOf, todayEntry, useHabits, useLiveHabits } from '@/data/habits'
import { actions, useStore } from '@/data/store'
import { PageHeader } from '@/shell'
import {
  Banner, BigRing, BottomSheet, BreathOrb, Button, CalendarLegend, Card, CardHeader, Chip, Chips, ConfirmDialog, Dial, Disclosure,
  DuoItem, GlassButton, GlassCapsule, Heatmap, HabitRow, LevelBars, MonthCalendar, MoodFaces, PaceLines, PatternRow, PillBars,
  RangeMeter, RingTrio, SegBar, Segmented, Skeleton, StatNumber, Stats, Steps, StreakDots, TextArea, ToastView, TrendCard, Trip,
  WeekGrid, WeekGridLegend, WeekStrip, Why, countWord,
} from '@/ui'

function Item({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <section className="gal-item" aria-label={name}>
      <h2 className="t-label">{name}</h2>
      {children}
    </section>
  )
}

export default function Gallery() {
  const [seg, setSeg] = useState('7')
  const [mood, setMood] = useState<number | null>(3)
  const [method, setMethod] = useState('calm')
  const [sheet, setSheet] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const day = HABIT_TODAY.day
  const h = (c: string) => HABITS.find((x) => x.code === c)!
  // the streak dots read the live habit (its streak follows the 60-day log, data/habits.ts)
  const evening = useLiveHabits().find((x) => x.code === 'evening-journal') ?? h('evening-journal')
  // the one streak rule (today counts once done): the dots draw today apart, so they take the run before it
  const hs = useHabits((s) => s)
  const eveToday = useStore((s) => s.habitToday['evening-journal'])
  const eveStreak = streakOf(evening, hs, eveToday)
  const eveDone = todayEntry('evening-journal', eveToday, hs)?.state === 'done'
  const o3 = OUTCOMES[2], o4 = OUTCOMES[3]
  return (
    <>
      <PageHeader title="ورقة العناصر" meta="كل مكوّن مشترك ببيانات وهمية · ليست صفحة في التطبيق" />
      <div className="gal">
        <Item name="RingTrio · ثلاث حلقات في بطاقة">
          <Card><RingTrio items={[
            { key: 'h', label: 'العادات', hue: 'hab', value: 44, figure: '7/16', unit: 'عادة', spoken: 'العادات 7 من 16' },
            { key: 'f', label: 'التركيز', hue: 'foc', value: 42, figure: '50', unit: 'من 120 د', spoken: 'التركيز 50 من 120' },
            { key: 'm', label: 'المزاج', hue: 'moo', value: 60, figure: '3/5', unit: 'صباحاً', spoken: 'المزاج 3 من 5' },
          ]} /></Card>
        </Item>
        <Item name="Dial + Trip · المؤشر المدرّج">
          <Card><CardHeader icon="pulse" hue="foc" title="درجة التركيز" sub="أمس · تقدير من الجلسات" chevron />
            <div className="dialwrap"><Trip column items={[{ label: 'الأعلى هذا الأسبوع', value: 88 }, { label: 'الأدنى', value: 41 }, { label: 'المتوسط', value: 69 }]} /><Dial value={72} label="درجة التركيز 72 من 100" /></div>
          </Card>
        </Item>
        <Item name="SegBar · الشريط المقطّع">
          <Card><div style={{ display: 'grid', gap: 12 }}>
            <CardHeader icon="chart" hue="hab" title="العادات في آخر 7 أيام" sub="31 من 42 مستحقة" className="m0" />
            <SegBar inset value={74} icon="check" spoken="74 بالمئة" />
            <SegBar inset value={42} hue="foc" icon="timer" spoken="التركيز اليوم 42 بالمئة" />
          </div></Card>
        </Item>
        <Item name="LevelBars · أشرطة المستويات">
          <Card><CardHeader icon="layers" hue="foc" title="عمق التركيز هذا الأسبوع" sub="المجموع 7 س 10 د" /><LevelBars rows={FOCUS_DEPTH} /></Card>
        </Item>
        <Item name="TrendCard · بطاقة الاتجاه">
          <div style={{ display: 'grid', gap: 10 }}>
            <TrendCard code={o3.code} title={o3.title} value={`${o3.pace}%`} valueNote="من المطلوب حتى اليوم" status="على الوتيرة" hue="hab" spark={o3.spark} to="goals/g-o3-1" />
            <TrendCard code={o4.code} title={o4.title} value={`${o4.pace}%`} valueNote="من المطلوب حتى اليوم" status="خلف الوتيرة: الوحدة الثالثة" hue="late" spark={o4.spark} />
          </div>
        </Item>
        <Item name="WeekStrip · شريط أيام الأسبوع">
          <Card><WeekStrip days={WEEK_DAYS.map((d, i) => ({ ...d, pct: WEEK_COMPLETION[i], today: i === 6 }))} /></Card>
        </Item>
        <Item name="HabitRow · الحالات">
          <div className="rows">
            <HabitRow habit={h('english-min')} today={day['english-min']} onTick={() => {}} onStep={() => {}} onSkip={() => {}} />
            <HabitRow habit={h('water')} today={day.water} onUntick={() => {}} />
            <HabitRow habit={h('read-20')} today={day['read-20']} onUntick={() => {}} />
            <HabitRow habit={h('morning-walk')} today={day['morning-walk']} onUnskip={() => {}} />
            <HabitRow habit={h('english-talk')} today={day['english-talk']} late="دون وتيرة الأسبوع: 1 من 3" onTick={() => {}} onSkip={() => {}} onStep={() => {}} />
            <HabitRow habit={h('no-soda')} today={day['no-soda']} onSlip={() => {}} />
            <HabitRow habit={h('sleep-12')} today={day['sleep-12']} disabledNote="غير مجدولة اليوم" />
          </div>
        </Item>
        <Item name="WeekGrid + Stats · شبكة الأسبوع والأرقام">
          <Card hue="hab">
            <WeekGrid days={WEEK_DAYS.map((d) => d.day)} rows={HABITS.slice(0, 6).map((x) => ({ code: x.code, name: HABIT_SHORT[x.code] ?? x.title, icon: x.icon, hue: x.hue, week: x.week }))} />
            <WeekGridLegend />
            <Stats>
              <StatNumber value={74} unit="%" label="نسبة الإنجاز" hue="hab" />
              <StatNumber value={31} label="تسجيلاً" hue="foc" />
              <StatNumber value={12} unit=" يوماً" label="أطول سلسلة" hue="moo" />
              <StatNumber value={3} label="أيام كاملة" hue="bre" />
            </Stats>
          </Card>
        </Item>
        <Item name="MonthCalendar · تقويم الشهر">
          <Card><div className="cal-h"><h3>نوفمبر 2026</h3></div><MonthCalendar marks={NOVEMBER_MARKS} /><CalendarLegend /></Card>
        </Item>
        <Item name="BigRing + DuoItem · الحلقة الكبرى">
          <Card><BigRing value={72} hue="hab" figure="72%" caption="معدّل نوفمبر حتى اليوم" spoken="72 بالمئة">
            <DuoItem icon="flame" hue="moo" value={12} unit=" يوماً" label="أطول سلسلة" />
            <DuoItem icon="cal" hue="hab" value={5} unit=" أيام" label="أيام كاملة" />
          </BigRing></Card>
        </Item>
        <Item name="MoodFaces · الوجوه الخمسة (وفي ورقة)">
          <Card><MoodFaces value={mood} onChange={setMood} /><div style={{ marginTop: 12 }}><Button variant="tonal" size="m" onClick={() => setSheet(true)}>فتح ورقة المزاج</Button></div></Card>
          <BottomSheet open={sheet} onOpenChange={setSheet} title="كيف كان اليوم؟" description="للوعي الذاتي، ويُحفظ مع إغلاق اليوم.">
            <MoodFaces value={mood} onChange={setMood} />
          </BottomSheet>
        </Item>
        <Item name="BreathOrb + PatternRow · كرة التنفّس">
          <Card><div style={{ display: 'grid', gap: 14 }} role="radiogroup" aria-label="الأسلوب">
            <BreathOrb live method={BREATH_METHODS.find((m) => m.id === method)} label="كرة التنفّس" />
            {/* the shared orb draws neither a hold nor the short second inhale (review m-4): those methods are the breath page's PacedOrb */}
            {BREATH_METHODS.filter((m) => !m.holds && !m.inhale2).map((m) => <PatternRow key={m.id} method={m} selected={m.id === method} onSelect={() => setMethod(m.id)} />)}
          </div></Card>
        </Item>
        <Item name="Segmented + PillBars · المبدّل وأعمدة الكبسولات">
          <Card><div style={{ display: 'grid', gap: 18 }}>
            <Segmented label="المدة" value={seg} onChange={setSeg} options={[{ id: '7', label: '7 أيام' }, { id: '30', label: '30 يوماً' }]} />
            <CardHeader icon="smile" hue="moo" title="المزاج" sub="المتوسط 3.6 من 5" />
            <PillBars values={MOOD_WEEK} labels={WEEK_DAYS.map((d) => d.short)} spoken="المزاج في آخر 7 أيام" />
          </div></Card>
        </Item>
        <Item name="Heatmap · خريطة النقاط">
          <Card><CardHeader icon="cal" hue="hab" title="سجل العادات" sub={withHijri("من 30 أغسطس إلى اليوم")} /><Heatmap weeks={habitHistory()} spoken="سجل 12 أسبوعاً" /></Card>
        </Item>
        <Item name="RangeMeter · مقياس المدى">
          <Card><CardHeader icon="lang" hue="foc" title="الوتيرة مقابل المطلوب" sub="الخط العمودي: المطلوب حتى اليوم" /><RangeMeter value={71} required={64} spoken="الوتيرة 71 والمطلوب 64" /></Card>
        </Item>
        <Item name="PaceLines · خطّا الوتيرة">
          <Card><CardHeader title="الفعلي مقابل المطلوب" sub="تراكمي، الأقدم يميناً" /><PaceLines hue="hab" actual={o4.actual} required={o4.required} labels={['31 أكت', '7', '14', '21', 'اليوم']} spoken="الفعلي 10 والمطلوب 24: متأخر" /></Card>
        </Item>
        <Item name="GlassButton + GlassCapsule · الأزرار الزجاجية">
          <div className="au-patch" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <GlassButton icon="back" label="رجوع" />
            <GlassCapsule items={[{ icon: 'share', label: 'مشاركة' }, { icon: 'info', label: 'معلومات' }]} />
            <GlassButton icon="x" label="إغلاق" />
          </div>
        </Item>
        <Item name="ToastView · التنبيه مع «تراجع»">
          <div className="au-patch" style={{ display: 'flex', alignItems: 'flex-end' }}>
            <div style={{ width: '100%' }}><ToastView text="سُجّلت: تنفّس بطيء" onUndo={() => {}} /></div>
          </div>
          <Button variant="tonal" size="m" onClick={() => actions.toast('سُجّلت: كوب ماء', { undo: () => {} })}>إظهار تنبيه حي</Button>
        </Item>
        <Item name="StreakDots · دوائر السلسلة">
          <Card><CardHeader icon="pen" hue="moo" title={evening.title} sub={`الحالية ${eveStreak} · الأطول ${Math.max(eveStreak, bestStreakOf(evening, hs, eveToday))}`} /><StreakDots done={eveDone ? eveStreak - 1 : eveStreak} today={eveDone ? 'done' : 'due'} spoken={`سلسلة ${countWord(eveStreak, 'يوم')}`} /></Card>
        </Item>
        <Item name="Buttons · الدرجات الأربع">
          <Card><div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <Button variant="primary" icon="play">بارز</Button><Button variant="tonal">ثانوي</Button><Button variant="quiet">هادئ</Button>
            <Button variant="danger" onClick={() => setConfirm(true)}>حذف كل البنود</Button><Button variant="primary" loading>يحفظ</Button><Button variant="primary" disabled>معطّل</Button>
          </div><Why>«حفظ» معطّل حتى يُكتب نص.</Why></Card>
          <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="حذف كل البنود؟" consequence="تُحذف البنود الخمسة من هذه القائمة، ولا يمكن التراجع." confirmLabel="حذف البنود" onConfirm={() => {}} />
        </Item>
        <Item name="Fields · الحقل والطي والخطوات والرقائق">
          <Card><div style={{ display: 'grid', gap: 12 }}>
            <Steps total={3} done={1} />
            <TextArea label="إنجاز اليوم" defaultValue="أنهيت الوحدة الثانية." />
            <TextArea label="درس اليوم" error="النص أطول من 500 حرف." defaultValue="…" />
            <Disclosure summary="دقيقة واحدة" note="اختياري"><p className="t-label">ثلاثة منزلقات بلا قيمة حتى تُختار.</p></Disclosure>
            <Chips label="المشاعر"><Chip on>رضا</Chip><Chip>هدوء</Chip><Chip>تعب</Chip></Chips>
          </div></Card>
        </Item>
        <Item name="Banner + Skeleton · الحالات">
          <Card><div style={{ display: 'grid', gap: 10 }}>
            <Banner tone="err" action={<Button variant="quiet" icon="refresh">إعادة المحاولة</Button>}>تعذّر التحديث الآن. هذه آخر نسخة محفوظة.</Banner>
            <Banner tone="off">التسجيل يُحفظ على هذا الجهاز، ويُرسل عند عودة الاتصال.</Banner>
            <Banner tone="info">نسخة جديدة متاحة.</Banner>
            <Skeleton h={68} shape="row" />
          </div></Card>
        </Item>
      </div>
    </>
  )
}
