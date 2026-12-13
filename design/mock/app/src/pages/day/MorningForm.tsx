/* يومية الصباح: three short steps (م3) — the priorities and the planned minutes, the line of enthusiasm
   and gratitude, the free text. One save in the sticky glass bar, always in reach (ع13). After the save
   the same button becomes the next step of the day (م2), and a change makes it «حفظ الصباح» again.
   Every field of the real MorningForm has a place: «اقتراح أولويات» with «قبول» and «استبدال» and the
   source of each proposal, the planned minutes, the enthusiasm line, three gratitude lines, the journal,
   and the AI summary of the day when the check-in is set to the morning. */
import { useEffect, useRef, useState } from 'react'
import { FOCUS_PLANS } from '@/data/mock'
import { actions, useStore } from '@/data/store'
import { useDay } from '@/mock/day'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { AiLine, Badge, Banner, Button, Card, CardHeader, Chip, Chips, Code, TextArea, TextField, TransitionPanel, countWord, minutesWord } from '@/ui'
import { dayKey, morningAnswers, patchDay, useDayLocal, type MorningDraft, type Slot } from './dayState'
import { DAY_LIMITS, MORNING_INSIGHT, MORNING_STEPS, MORNING_SUGGESTIONS, PLANNED_MINUTES } from './mock-extra'
import { MorningRitual } from './MorningRitual'
import { SaveBar } from './parts'

const FAVORITE = FOCUS_PLANS.find((p) => p.favorite)!
const SLIDE = { enter: { x: -24, opacity: 0 }, center: { x: 0, opacity: 1 }, exit: { x: 24, opacity: 0 } }

export function MorningForm({ step, setStep, aiMorning, consent }: {
  step: number
  setStep: (i: number) => void
  /** the AI check-in is set to the morning: its summary card shows here */
  aiMorning: boolean
  /** the AI has no consent yet: «اقتراح أولويات» shows the consent notice first */
  consent: boolean
}) {
  const { time, pageState } = useMock()
  const day = useDay()
  const layout = useLayout()
  const key = dayKey(time, pageState)
  const local = useDayLocal(key)
  const m = local.morning
  const [ask, setAsk] = useState<'idle' | 'loading' | 'error' | 'consent' | 'none'>('idle')
  const [busy, setBusy] = useState(false)
  // the AI consent is the app's one (shared with «اسأل», the review and the settings)
  const agreed = useStore((st) => st.aiConsent)
  useEffect(() => { if (consent) actions.withdrawConsent() }, [consent])
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const offline = pageState === 'offline'
  const empty = pageState === 'empty'
  const answers = morningAnswers(m)
  const dirty = JSON.stringify(answers) !== local.morningSaved
  const update = (p: Partial<MorningDraft>) => patchDay(key, (d) => ({ morning: { ...d.morning, ...p }, line: d.line?.kind === 'refused' ? d.line : null }))
  const setSlot = (i: number, s: Slot) => update({ slots: m.slots.map((x, j) => (j === i ? s : x)) })

  /* «اقتراح أولويات»: fills the slots that hold no words of the person (never by itself) */
  const suggest = (granted = false) => {
    if (!agreed && !granted) return setAsk('consent')
    setAsk('loading')
    timer.current = window.setTimeout(() => {
      if (pageState === 'error') return setAsk('error')
      if (empty) return setAsk('none')
      setAsk('idle')
      update({
        slots: m.slots.map((s, i) => {
          const free = s.mode === 'suggested' || (s.mode === 'own' && s.title.trim() === '')
          const p = MORNING_SUGGESTIONS[i]
          return p && free ? { title: p.title, mode: 'suggested', source: p.source } : s
        }),
      })
    }, 900)
  }

  /* the planning ritual hands its picks over: they fill the free priority slots, with an undo */
  const adopt = (titles: string[]): number[] => {
    const before = m.slots
    const used: number[] = []
    let k = 0
    const slots = m.slots.map((s, i) => {
      if (s.mode === 'own' && !s.title.trim() && k < titles.length) { used.push(i); return { title: titles[k++], mode: 'own' as const } }
      return s
    })
    if (!used.length) return []
    update({ slots })
    actions.toast(`أُضيفت ${countWord(used.length, 'أولوية')} من طقس التخطيط`, { undo: () => update({ slots: before }) })
    return used
  }

  /* the one save */
  const save = () => {
    if (busy) return
    setBusy(true)
    timer.current = window.setTimeout(() => {
      setBusy(false)
      if (pageState === 'error') { patchDay(key, { line: { kind: 'refused', part: 'morning' } }); return }
      const before = local.morningSaved
      patchDay(key, { morningSaved: JSON.stringify(answers), line: { kind: offline ? 'device' : 'sent', part: 'morning' } })
      actions.saveMorning({
        text: offline ? 'حُفظ الصباح على هذا الجهاز' : 'حُفظ الصباح',
        undo: () => patchDay(key, { morningSaved: before, line: { kind: 'undone', part: 'morning' } }),
      })
    }, 500)
  }

  const savedNow = !dirty && local.morningSaved !== null
  let primary
  if (!savedNow) primary = <Button variant="primary" icon="check" wide loading={busy} onClick={save}>حفظ الصباح</Button>
  else if (day.next === 'focus') primary = <Button variant="primary" icon="play" wide to={`focus?plan=${FAVORITE.id}&start=1`}>{`بدء تركيز ${FAVORITE.minutes} دقيقة`}</Button>
  else if (day.next === 'close') primary = <Button variant="primary" icon="moon" wide to="day/evening">إغلاق اليوم</Button>
  else primary = <Button variant="tonal" icon="moon" wide to="day/evening">أُغلق اليوم · عرض المساء</Button>

  let line
  const l = local.line?.part === 'morning' ? local.line : null
  if (l?.kind === 'refused') line = <><span className="dy-err">{`تعذّر الحفظ · لم يستجب الخادم · النص محفوظ على الجهاز`}</span><button type="button" className="btn quiet sm" onClick={save}>إعادة المحاولة</button></>
  else if (l?.kind === 'undone') line = <span>أُلغي الحفظ، والنص باقٍ مسودة</span>
  else if (savedNow && l?.kind === 'device') line = <span>حُفظ على هذا الجهاز · يُرسل عند عودة الاتصال</span>
  else if (savedNow) line = <span>{`حُفظ الصباح · ${countWord(answers.priorities.length, 'أولوية')} · ${m.planned ? `${minutesWord(m.planned)} مقررة` : 'بلا دقائق مقررة'}`}</span>
  else line = <span>{local.morningSaved ? 'تعديل لم يُحفظ بعد' : 'ثلاث خطوات، والأولويات وحدها تكفي للحفظ'}</span>

  const next = step < 2 && (
    <div className="dy-nav">
      {step > 0 && <Button variant="quiet" icon="back" onClick={() => setStep(step - 1)}>السابق</Button>}
      <span className="grow" />
      <Button variant="tonal" onClick={() => setStep(step + 1)}>{`التالي: ${MORNING_STEPS[step + 1].title}`}</Button>
    </div>
  )

  const prioritiesCard = (
    <Card as="section" aria-labelledby="m-prio">
      <CardHeader
        icon="flag" hue="hab" id="m-prio" title="الأولويات" sub="ثلاث على الأكثر" level={2}
        end={<Button variant="tonal" size="m" icon="sparkle" loading={ask === 'loading'} disabled={offline || ask === 'loading'} onClick={() => suggest()}>اقتراح أولويات</Button>}
      />
      {ask === 'loading' && <p className="t-small dy-status" role="status">جارٍ التحليل</p>}
      {ask === 'error' && <Banner tone="err" action={<Button variant="quiet" icon="refresh" onClick={() => suggest()}>إعادة المحاولة</Button>}>تعذّر التحليل اليوم. الأولويات تُكتب يدوياً.</Banner>}
      {ask === 'none' && <Banner tone="info">لا بيانات كافية للاقتراح بعد. يظهر الاقتراح بعد أيام من التسجيل.</Banner>}
      {ask === 'consent' && (
        <div className="dy-consent">
          <p>الذكاء الاصطناعي متوقف حتى الموافقة. الاقتراح يرسل أسماء الأهداف والعادات وملخص الأمس إلى مزوّد الذكاء الاصطناعي.</p>
          <div className="dy-row"><Button variant="tonal" icon="check" onClick={() => { actions.grantConsent(); suggest(true) }}>الموافقة والاقتراح</Button><Button variant="quiet" onClick={() => setAsk('idle')}>ليس الآن</Button></div>
        </div>
      )}
      <ol className="dy-slots">
        {m.slots.map((s, i) => (
          <li key={i}>
            {s.mode === 'own' ? (
              <TextField label={`الأولوية ${i + 1}`} value={s.title} maxLength={DAY_LIMITS.title} onChange={(e) => setSlot(i, { ...s, title: e.currentTarget.value })} />
            ) : (
              <div className={`dy-sugg ${s.mode}`}>
                <span className="dy-sugg-n n" aria-hidden="true">{i + 1}</span>
                <div className="grow">
                  <p className="dy-sugg-t">{s.title}</p>
                  {s.source && (
                    <p className="t-small">
                      {s.mode === 'suggested' ? 'مقترحة · ' : ''}المصدر: {s.source.kind}
                      {s.source.code ? <> · <Code>{s.source.code}</Code></> : <> · {s.source.name}</>}
                    </p>
                  )}
                </div>
                <div className="dy-sugg-a">
                  {s.mode === 'suggested' ? (
                    <Button variant="tonal" size="m" onClick={() => setSlot(i, { ...s, mode: 'accepted' })} aria-label={`قبول: ${s.title}`}>قبول</Button>
                  ) : (
                    <Badge tone="hue" hue="hab">مقبولة</Badge>
                  )}
                  <Button variant="quiet" size="m" onClick={() => setSlot(i, { title: '', mode: 'own' })} aria-label={`استبدال: ${s.title}`}>استبدال</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>
    </Card>
  )

  const minutesCard = (
    <Card as="section" aria-labelledby="m-min">
      <CardHeader icon="timer" hue="foc" id="m-min" title="الدقائق المقررة للتركيز" sub="خيار واحد، ولمسة ثانية تمسحه" level={2} />
      <Chips label="الدقائق المقررة">
        {PLANNED_MINUTES.map((n) => (
          <Chip key={n} on={m.planned === n} onClick={() => update({ planned: m.planned === n ? null : n })}>
            <span className="n">{n}</span> دقيقة
          </Chip>
        ))}
      </Chips>
    </Card>
  )

  const insight = aiMorning && (
    <Card as="section" aria-labelledby="m-ai" hue="foc">
      <CardHeader icon="sparkle" hue="foc" id="m-ai" title="ملخص اليوم من الذكاء" sub="رؤية الصباح · تقدير" level={2} />
      <div className="dy-ai">
        {MORNING_INSIGHT.lines.map((x, i) => <AiLine key={x} id={`morning-${i}`} text={x} plain={x} from={`يومية الصباح ومزاجك المسجّل بإذنك (${countWord(MORNING_INSIGHT.sources, 'مصدر')}).`} />)}
      </div>
    </Card>
  )

  const panels = [
    <div key="s1" className="dy-stack">
      {insight}
      <MorningRitual dayKey={key} slots={m.slots} empty={empty} onAdopt={adopt} />
      {prioritiesCard}
      {minutesCard}
      {next}
    </div>,
    <div key="s2" className="dy-stack">
      <Card as="section" aria-labelledby="m-ent">
        <CardHeader icon="sparkle" hue="moo" id="m-ent" title="سطر الحماس" sub="اختياري" level={2} />
        <TextField label="ما يُنتظر اليوم" hint="سطر واحد" value={m.enthusiasm} maxLength={DAY_LIMITS.enthusiasm} onChange={(e) => update({ enthusiasm: e.currentTarget.value })} />
      </Card>
      <Card as="section" aria-labelledby="m-grat">
        <CardHeader icon="heart" hue="moo" id="m-grat" title="الامتنان" sub="اختياري، حتى ثلاثة أسطر" level={2} />
        <div className="dy-fields">
          {m.gratitude.map((g, i) => (
            <TextField key={i} label={`الامتنان ${i + 1}`} value={g} maxLength={DAY_LIMITS.gratitude} onChange={(e) => update({ gratitude: m.gratitude.map((x, j) => (j === i ? e.currentTarget.value : x)) })} />
          ))}
        </div>
      </Card>
      {next}
    </div>,
    <div key="s3" className="dy-stack">
      <Card as="section" aria-labelledby="m-note">
        <CardHeader icon="pen" hue="moo" id="m-note" title="اليومية" sub="اختياري" level={2} />
        <TextArea
          label="نص حر"
          hint="يبقى مسودة على هذا الجهاز حتى يُرسل"
          rows={layout === 'phone' ? 6 : 8}
          maxLength={DAY_LIMITS.note}
          value={m.note}
          onChange={(e) => update({ note: e.currentTarget.value })}
        />
      </Card>
      <div className="dy-nav"><Button variant="quiet" icon="back" onClick={() => setStep(1)}>السابق</Button></div>
    </div>,
  ]

  return (
    <div className="dy-form">
      <TransitionPanel activeIndex={step} variants={SLIDE} transition={{ duration: 0.22, ease: 'easeOut' }}>{panels}</TransitionPanel>
      <SaveBar line={line}>{primary}</SaveBar>
    </div>
  )
}
