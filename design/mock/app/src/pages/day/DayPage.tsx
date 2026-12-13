/* اليوم: one page for the morning and the evening (the real app: /day/morning and /day/evening), with
   the switch in the head, the steps of the ritual, the form, and the context of the day.
   #day opens the side the hour asks for: the morning before 15:00, the evening after (part.ts).
   1440: the form and its sticky save in the main column, the context column beside it (as today).
   768 and 390: one column, the context folded into one line at the head (02-ia §2.2).
   Page states: loading draws skeletons in the form's shape; empty is a first day (no morning
   priorities, no habits, no history); error keeps the form and its draft with a banner, and a save is
   refused with its reason; offline keeps everything, the save stays on the device, and AI waits. */
import { useEffect } from 'react'
import { TODAY } from '@/data/mock'
import { actions } from '@/data/store'
import { useDay } from '@/mock/day'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import { Banner, Button, Icon, Segmented, Skeleton, StateFrame } from '@/ui'
import { dayKey, patchDay, useDayLocal } from './dayState'
import { DayTimeline } from './DayTimeline'
import { EveningForm } from './EveningForm'
import { EVENING_STEPS, MORNING_STEPS, YESTERDAY } from './mock-extra'
import { MorningForm } from './MorningForm'
import { ContextColumn, ContextLine, DaySteps } from './parts'
import './day.css'

type Part = 'morning' | 'evening'

function FormSkeleton({ desk }: { desk: boolean }) {
  const form = (
    <div className="dy-stack">
      <Skeleton h={44} shape="pill" />
      <Skeleton card h={150} shape="card" />
      <Skeleton card h={190} shape="card" />
      <Skeleton h={52} shape="field" />
    </div>
  )
  if (!desk) return form
  return (
    <div className="dy-grid">
      {form}
      <Skeleton card h={420} shape="card" />
    </div>
  )
}

export function DayPage({ part, query, setQuery }: PageProps & { part: Part }) {
  const layout = useLayout()
  const { time, pageState } = useMock()
  // `?consent=1` (index entry): the shared AI consent given, so the closing shows its AI block (G4)
  useEffect(() => { if (query.consent === '1') actions.grantConsent() }, [query.consent])
  const day = useDay()
  const key = dayKey(time, pageState)
  const local = useDayLocal(key)
  const held = query.draft === 'held' && local.yesterday === 'pending'
  const steps = part === 'morning' ? MORNING_STEPS : EVENING_STEPS
  const step = Math.min(2, Math.max(0, Number(query.step ?? '1') - 1 || 0))
  const setStep = (i: number) => setQuery({ step: i === 0 ? undefined : String(i + 1) })
  const empty = pageState === 'empty'
  const desk = layout === 'desk'

  const title = held ? 'يومية مساء أمس' : part === 'morning' ? 'يومية الصباح' : 'يومية المساء'
  const meta = held ? `${YESTERDAY.label} · لم يُحفظ بعد` : `${TODAY.dateLong} · ${TODAY.cycleLine}`
  const seg = (
    <Segmented
      label="الفترة"
      layout={layout === 'phone' ? 'fill' : 'fit'}
      value={part}
      options={[{ id: 'morning', label: 'الصباح', icon: 'sun', to: 'day/morning' }, { id: 'evening', label: 'المساء', icon: 'moon', to: 'day/evening' }]}
    />
  )

  /* yesterday's unsaved words (the real app's notice, kept as is) */
  const showYesterday = query.draft === 'yesterday' && local.yesterday === 'pending' && !held
  const yesterdayNotice = showYesterday && (
    <div className="dy-notice" role="region" aria-label="نص يوم أمس">
      <Banner tone="info" icon="pen">
        <b>نص يوم أمس لم يُحفظ بعد</b> <span className="t-small">(المساء · {YESTERDAY.label})</span>
      </Banner>
      <div className="dy-row">
        <Button variant="tonal" size="m" icon="edit" onClick={() => (part === 'evening' ? setQuery({ draft: 'held', step: '3' }) : navigate('day/evening?draft=held&step=3'))}>فتحه</Button>
        <Button variant="quiet" size="m" icon="x" onClick={() => {
          patchDay(key, { yesterday: 'gone' })
          actions.toast('حُذف نص يوم أمس', { undo: () => patchDay(key, { yesterday: 'pending' }) })
        }}>حذفه</Button>
      </div>
    </div>
  )
  const heldNotice = held && (
    <div className="dy-notice" role="region" aria-label="نص يوم أمس">
      <Banner tone="info" icon="pen" action={<Button variant="quiet" onClick={() => setQuery({ draft: undefined, step: undefined })}>الانتقال إلى اليوم</Button>}>
        {`هذا نص ${YESTERDAY.label}. يُحفظ ليومه بالزر في الأسفل.`}
      </Banner>
    </div>
  )

  const form = part === 'morning' ? (
    <MorningForm step={step} setStep={setStep} aiMorning={query.ai === 'morning'} consent={query.consent === '0'} />
  ) : (
    <EveningForm
      step={step}
      setStep={setStep}
      held={held}
      closedQuery={query.closed === '1'}
      onHeldDone={(saved) => {
        patchDay(key, { yesterday: 'gone' })
        setQuery({ draft: undefined, step: undefined })
        if (saved) actions.toast(`حُفظ النص ليوم ${YESTERDAY.label}`)
      }}
    />
  )
  const folded = part === 'evening' && day.dayClosed && !held

  const main = (
    <div className="dy-main">
      {!desk && <ContextLine empty={empty} />}
      {!desk && <DayTimeline mode="fold" empty={empty} openByDefault={layout === 'tablet'} />}
      {!folded && <DaySteps steps={steps} current={step} onSelect={setStep} label={part === 'morning' ? 'خطوات الصباح' : 'خطوات المساء'} />}
      <StateFrame
        skeleton={null}
        errorText="تعذّر التحديث. هذه آخر نسخة، والمسودة باقية."
        offlineText="يُحفظ على الجهاز، والاقتراح ينتظر الاتصال."
      >
        {empty && !day.dayClosed && (
          <div className="state-msg dy-first" role="status">
            <span className="tile t-hab" aria-hidden="true"><Icon name="sparkle" /></span>
            <div>
              <h3>أول يوم في «يومي»</h3>
              <p>لا سجل سابق ولا أولويات بعد. ما يُكتب هنا يبدأ السجل، و«في مثل هذا اليوم» يظهر بعد أسبوع.</p>
            </div>
          </div>
        )}
        {form}
      </StateFrame>
    </div>
  )

  return (
    <>
      <PageHeader title={title} meta={meta} actions={layout !== 'phone' ? seg : undefined} />
      {layout === 'phone' && seg}
      {yesterdayNotice}
      {heldNotice}
      <StateFrame skeleton={<FormSkeleton desk={desk} />} state={pageState === 'loading' ? 'loading' : 'normal'}>
        {desk ? (
          <div className="dy-grid">
            {main}
            <div className="dy-side">
              <DayTimeline mode="card" empty={empty} />
              <ContextColumn empty={empty} />
            </div>
          </div>
        ) : main}
      </StateFrame>
    </>
  )
}

/** #day: the side the hour asks for. */
export function DayAuto(props: PageProps) {
  const day = useDay()
  return <DayPage {...props} part={day.beforeSwitch ? 'morning' : 'evening'} />
}
export const DayMorning = (p: PageProps) => <DayPage {...p} part="morning" />
export const DayEvening = (p: PageProps) => <DayPage {...p} part="evening" />
