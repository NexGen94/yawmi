/* أول عادة في أقل من دقيقة (م8، W8): مجال، ثم قالب صغير، ثم تذكير اختياري. شعارها «ابدأ صغيراً».
   JTBD: حين أفتح التطبيق لأول مرة أريد عادة واحدة تعمل الآن حتى أجرّب دون أن أملأ نموذجاً طويلاً.
   ثلاث لمسات وزرّ: كل خطوة لمسة واحدة تنقلك إلى التي بعدها، والتذكير اختياري ومُعطَّل افتراضياً (لا تذكير بلا إذن).
   القوالب صغيرة عمداً (لمسة أو دقائق قليلة، كوب ماء): Tiny Habits وFogg B=MAP. لا مكتبة شخصية ولا أسماء من خطة أحد:
   المجالات والقوالب عامة، والمجال بكلمات المستخدم نفسه (يكتب غيرها في الخطوة الثانية). */
import { useState } from 'react'
import { TODAY, type Habit, type HabitGroup, type IconName } from '@/data/mock'
import { actions } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { navigate } from '@/router/router'
import { PageHeader } from '@/shell'
import { Button, Card, Chip, Chips, Icon, Skeleton, StateFrame, Steps, TextField } from '@/ui'
import { hbActions } from './hb-store'
import './habits.css'

interface Tpl { title: string; icon: IconName; kind: 'boolean' | 'duration'; target: number; unit: string; group: HabitGroup; note: string }
const AREAS: { id: string; label: string; icon: IconName; tpls: Tpl[] }[] = [
  { id: 'body', label: 'الجسم', icon: 'heart', tpls: [
    { title: 'كوب ماء بعد الاستيقاظ', icon: 'drop', kind: 'boolean', target: 1, unit: 'مرة', group: 'wake', note: 'لمسة واحدة' },
    { title: 'مشي 10 دقائق', icon: 'walk', kind: 'duration', target: 10, unit: 'دقيقة', group: 'day', note: '10 دقائق' },
    { title: 'تمدّد دقيقتين قبل النوم', icon: 'leaf', kind: 'duration', target: 2, unit: 'دقيقة', group: 'night', note: 'دقيقتان' },
  ] },
  { id: 'learn', label: 'التعلّم', icon: 'book', tpls: [
    { title: 'قراءة صفحة واحدة', icon: 'book', kind: 'boolean', target: 1, unit: 'مرة', group: 'day', note: 'صفحة' },
    { title: 'كلمة جديدة كل يوم', icon: 'lang', kind: 'boolean', target: 1, unit: 'مرة', group: 'day', note: 'كلمة' },
    { title: 'تعلّم 5 دقائق', icon: 'layers', kind: 'duration', target: 5, unit: 'دقيقة', group: 'day', note: '5 دقائق' },
  ] },
  { id: 'work', label: 'العمل', icon: 'target', tpls: [
    { title: 'تخطيط اليوم في 3 أسطر', icon: 'list', kind: 'boolean', target: 1, unit: 'مرة', group: 'wake', note: '3 أسطر' },
    { title: 'ترتيب المكتب دقيقتين', icon: 'layers', kind: 'duration', target: 2, unit: 'دقيقة', group: 'day', note: 'دقيقتان' },
    { title: 'إغلاق اليوم بسطر ختامي', icon: 'pen', kind: 'boolean', target: 1, unit: 'مرة', group: 'night', note: 'سطر' },
  ] },
  { id: 'home', label: 'البيت', icon: 'home', tpls: [
    { title: 'ترتيب السرير', icon: 'check', kind: 'boolean', target: 1, unit: 'مرة', group: 'wake', note: 'لمسة واحدة' },
    { title: 'مكالمة قصيرة لأحد الأهل', icon: 'phone', kind: 'boolean', target: 1, unit: 'مرة', group: 'day', note: 'مكالمة' },
    { title: 'ترتيب ركن واحد 5 دقائق', icon: 'layers', kind: 'duration', target: 5, unit: 'دقيقة', group: 'night', note: '5 دقائق' },
  ] },
  { id: 'calm', label: 'الهدوء', icon: 'wind', tpls: [
    { title: 'تنفّس بطيء دقيقة', icon: 'wind', kind: 'duration', target: 1, unit: 'دقيقة', group: 'wake', note: 'دقيقة' },
    { title: 'سطر امتنان قبل النوم', icon: 'pen', kind: 'boolean', target: 1, unit: 'مرة', group: 'night', note: 'سطر' },
    { title: 'جلسة تأمل 3 دقائق', icon: 'seated', kind: 'duration', target: 3, unit: 'دقيقة', group: 'day', note: '3 دقائق' },
  ] },
]
const REMINDERS = [
  { id: '', label: 'بلا تذكير' },
  { id: '08:00', label: '8:00 صباحاً' },
  { id: '13:00', label: '1:00 ظهراً' },
  { id: '21:00', label: '9:00 مساءً' },
]
const STEP_WORD = ['اختيار المجال', 'اختيار خطوة صغيرة', 'تذكير اختياري']

let made = 0
export default function FirstHabit() {
  const layout = useLayout()
  const [step, setStep] = useState(1)
  const [area, setArea] = useState<string | null>(null)
  const [tpl, setTpl] = useState<Tpl | null>(null)
  const [own, setOwn] = useState('')
  const [rem, setRem] = useState('')
  const a = AREAS.find((x) => x.id === area)

  const pickArea = (id: string) => { setArea(id); setTpl(null); setStep(2) }
  const pickTpl = (t: Tpl) => { setTpl(t); setStep(3) }
  const useOwn = () => { if (own.trim()) { setTpl({ title: own.trim(), icon: 'star', kind: 'boolean', target: 1, unit: 'مرة', group: 'day', note: 'مرة' }); setStep(3) } }
  const finish = () => {
    if (!tpl) return
    const h: Habit = {
      code: `first-${++made}`, title: tpl.title, icon: tpl.icon, hue: 'hab', group: tpl.group, kind: tpl.kind, unit: tpl.unit, target: tpl.target,
      step: tpl.kind === 'duration' ? 1 : undefined, period: 'day', schedule: 'كل يوم', strength: 0, streak: 0, bestStreak: 0, week: '------t', createdIso: TODAY.iso,
    }
    hbActions.saveHabit(h, { reminders: rem ? [{ time: rem, days: [0, 1, 2, 3, 4, 5, 6] }] : [], startIso: TODAY.iso, endIso: null, short: h.title.split(' ').slice(0, 2).join(' ') }, true)
    actions.toast(`أُضيفت «${h.title}». خطوة صغيرة تكفي لليوم.`)
    navigate('habits')
  }

  return (
    <>
      <PageHeader title="عادتك الأولى" meta="ثلاث لمسات، أقل من دقيقة" back="habits" crumbs={[{ label: 'العادات', to: 'habits' }, { label: 'عادتك الأولى' }]} />
      <StateFrame
        skeleton={<Card className="fh"><Skeleton w={120} h={18} /><Skeleton w="80%" h={28} /><Skeleton h={56} shape="row" /><Skeleton h={56} shape="row" /></Card>}
        errorText="تعذّر تحميل القوالب الآن. يمكن كتابة عادتك بكلماتك، وتبقى الخطوات كما هي."
        offlineText="القوالب على هذا الجهاز. إضافة العادة تُحفظ هنا وتُرسل عند عودة الاتصال."
      >
      <Card className="fh" aria-labelledby="fh-h">
        <div className="fh-top">
          <p className="as-kicker"><Icon name="sparkle" size="xs" />ابدأ صغيراً</p>
          <Steps total={3} done={step - 1} label={`الخطوة ${step} من 3: ${STEP_WORD[step - 1]}`} />
        </div>
        <h2 id="fh-h" className="fh-h" tabIndex={-1}>{step === 1 ? 'أي مجال تريد أن تبدأ منه؟' : step === 2 ? 'أي خطوة صغيرة جداً تناسب البداية؟' : 'هل تريد تذكيراً؟'}</h2>

        {step === 1 && (
          <>
            <p className="t-label">المجال كلمتك أنت، وتستطيع تغييره لاحقاً. القوالب هنا نقطة بداية فقط.</p>
            <div className="fh-areas" role="group" aria-label="المجالات">
              {AREAS.map((x) => (
                <button key={x.id} type="button" className="fh-area" onClick={() => pickArea(x.id)}><span className="tile t-hab"><Icon name={x.icon} /></span>{x.label}</button>
              ))}
            </div>
          </>
        )}

        {step === 2 && a && (
          <>
            <p className="t-label">في «{a.label}»: كل واحدة صغيرة، لمسة أو دقائق قليلة. الصغر هو السرّ.</p>
            <div className="fh-tpls" role="group" aria-label="القوالب">
              {a.tpls.map((t) => (
                <button key={t.title} type="button" className="fh-tpl" onClick={() => pickTpl(t)}>
                  <span className="tile t-hab"><Icon name={t.icon} /></span>
                  <span className="grow"><b>{t.title}</b><small>{t.note} · كل يوم</small></span>
                  <Icon name="chev" size="s" />
                </button>
              ))}
            </div>
            <div className="fh-own">
              <TextField id="fh-own" label="أو عادتك بكلماتك" value={own} onChange={(e) => setOwn(e.target.value)} maxLength={120} placeholder="مثل: ترتيب مكتبي دقيقتين" />
              <Button variant="tonal" size="m" disabled={!own.trim()} onClick={useOwn}>متابعة</Button>
            </div>
            <Button variant="quiet" icon="back" onClick={() => setStep(1)}>رجوع للمجالات</Button>
          </>
        )}

        {step === 3 && tpl && (
          <>
            <p className="fh-sum"><span className="tile t-hab"><Icon name={tpl.icon} /></span><b>{tpl.title}</b><small>كل يوم</small></p>
            <p className="t-label">التذكير اختياري ويبدأ مُعطَّلاً. لن نرسل شيئاً لم تطلبه.</p>
            <Chips label="وقت التذكير">
              {REMINDERS.map((r) => <Chip key={r.id || 'none'} on={rem === r.id} onClick={() => setRem(r.id)}>{r.label}</Chip>)}
            </Chips>
            <div className={layout === 'phone' ? 'fh-acts wide' : 'fh-acts'}>
              <Button variant="primary" icon="check" size={layout === 'phone' ? undefined : 'm'} wide={layout === 'phone'} onClick={finish}>إضافة العادة</Button>
              <Button variant="quiet" icon="back" onClick={() => setStep(2)}>رجوع</Button>
            </div>
          </>
        )}
      </Card>
      </StateFrame>
    </>
  )
}
