/* التأمل · الخمول (features round, N6; research §4.2, §4.6, §4.7). The third session, a sibling of
   focus and breathing with the same frame, and visibly not breathing: no orb and no ring. The card
   opens with the chosen minutes as a large rounded numeral over the quiet seated figure, the clock it
   ends at, and a preview of the session's «still line» with a tick for each interval bell. Then the
   choices (four chips 5 · 10 · 15 · 20 with 10 chosen, «مدة أخرى» 1–30, the interval bell, the bell's
   sound), the line that says where the minutes go (the habit «جلسة تأمل 10 دقائق»), the ONE «بدء
   التأمل 10 دقائق» and the safety line under it. The week card: three rounded numerals (minutes,
   sessions, the streak), the best streak and the seven days as pill bars.
   «كيف أتأمل؟» (info icon and text) in the header opens the explainer (MeditateGuide) and is kept in
   the address (?howto=1) so the index can open it.
   Entry: ?demo=fresh puts today's meditation back to «0 من 10», so finishing a ten-minute session shows
   the habit ticking itself (the mock's three moments all have it done at 7:30). */
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { WEEK_DAYS } from '@/data/mock'
import { bestStreakOf, entryOn, streakOf, useHabits } from '@/data/habits'
import { actions, useStore } from '@/data/store'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { navigate } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import {
  Button, Card, CardHeader, Disclosure, MinutesSlider, PillBars, Segmented, Skeleton, StatNumber, Stats, StateFrame, Switch, Why,
  countWord, cx, minutesWord, unitAfter,
} from '@/ui'
import MeditateGuide, { StepIcon } from './MeditateGuide'
import { bell } from './meditate-bell'
import { StillLine } from './meditate-parts'
import {
  BELL_WORD, MEDITATE_BELLS, MEDITATE_BELL_TIP, MEDITATE_FIRST_TIP, MEDITATE_HABIT, MEDITATE_HABIT_TITLE,
  MEDITATE_MAX_MINUTES, MEDITATE_MINUTES, MEDITATE_MIN_MINUTES, MEDITATE_OFFLINE, MEDITATE_SAFETY, MEDITATE_SOUND_HINT,
  MEDITATE_SOUND_LABEL, MEDITATE_TARGET, MEDITATE_WEEK_TARGET, bellMarks,
} from './meditate-extra'
import { SESSION_CLOCK } from './mock-extra'
import { BusyWhy, SessionBusy } from './parts'
import { clockText, sess, useBusyWith, useSess, wallClock } from './session-store'
import './sessions.css'

/* ---------- the week ---------- */
function pastMinutes(iso: string) {
  const e = entryOn(MEDITATE_HABIT, iso)
  if (!e) return 0
  if (e.state === 'done') return e.value ?? MEDITATE_TARGET
  if (e.state === 'partial') return e.value ?? 0
  return 0
}
export function useMeditateWeek() {
  const { pageState } = useMock()
  const habits = useHabits((s) => s)
  const today = useStore((s) => s.habitToday[MEDITATE_HABIT])
  const extra = useSess((s) => s.meditateExtra)
  const savedToday = useSess((s) => s.meditateToday)
  return useMemo(() => {
    const empty = pageState === 'empty'
    // empty: nothing before this visit; only what was saved now counts
    const todayMin = empty ? savedToday : (today?.value ?? 0) + extra
    const days = WEEK_DAYS.map((d, i) => (i === WEEK_DAYS.length - 1 ? todayMin : empty ? 0 : pastMinutes(d.iso)))
    const total = days.reduce((a, b) => a + b, 0)
    const count = days.filter((d) => d > 0).length
    const streak = empty ? (todayMin > 0 ? 1 : 0) : streakOf(MEDITATE_HABIT, habits, today)
    const best = empty ? streak : Math.max(streak, bestStreakOf(MEDITATE_HABIT, habits, today))
    return { days, total, count, streak, best, empty: total === 0 }
  }, [pageState, habits, today, extra, savedToday])
}

function WeekCard({ onStart }: { onStart: () => void }) {
  const w = useMeditateWeek()
  const { pageState } = useMock()
  const labels = WEEK_DAYS.map((d) => d.short)
  const max = Math.max(15, ...w.days)
  return (
    <Card hue="bre" aria-labelledby="mw-h">
      <CardHeader icon="seated" hue="bre" title="آخر 7 أيام" sub="دقائق التأمل يوماً بيوم" level={2} id="mw-h" />
      <StateFrame
        skeleton={<div className="mt-week-sk"><Skeleton h={56} shape="item" /><Skeleton h={80} shape="item" /></div>}
        empty={{ icon: 'seated', hue: 'bre', title: 'لا جلسات بعد', text: 'دقائق التأمل تظهر هنا يوماً بيوم.', action: <Button variant="tonal" icon="play" onClick={onStart}>بدء جلسة</Button> }}
        state={pageState === 'empty' && !w.empty ? 'normal' : undefined}
        errorText="تعذّر تحديث الأسبوع الآن. هذه آخر نسخة محفوظة."
        offlineText="الجلسات الجديدة تُحسب هنا عند عودة الاتصال."
      >
        <Stats cols={3}>
          <StatNumber value={w.total} label="دقائق الأسبوع" />
          {/* days with a session (two sessions on one day are one day), as the breathing week says it */}
          <StatNumber value={w.count} label="أيام فيها جلسة" />
          <StatNumber value={w.streak} label="أيام متتالية" />
        </Stats>
        <p className="mt-best">{`أفضل تتابع ${countWord(w.best, 'يوم')}`}</p>
        <PillBars
          values={w.days.map((d) => (d > 0 ? d : null))}
          labels={labels}
          hue="bre"
          max={max}
          unit={18}
          spoken={`دقائق التأمل كل يوم، من الأقدم إلى اليوم: ${w.days.map((d, i) => `${labels[i]} ${d ? minutesWord(d) : 'بلا جلسة'}`).join('، ')}`}
        />
      </StateFrame>
    </Card>
  )
}

/** The sessions saved in this visit, with the answer to the one question (its visible trace). */
function RecentCard() {
  const log = useSess((s) => s.meditateLog)
  if (!log.length) return null
  return (
    <Card aria-labelledby="mr-h">
      <CardHeader icon="clock" title="آخر الجلسات" level={2} id="mr-h" />
      <ul className="mt-recent">
        {log.map((e) => (
          <li key={e.id}>
            <b>{`اليوم ${e.clock}`}</b>
            <span>{[e.seconds >= e.planned * 60 ? minutesWord(e.minutes) : `${clockText(e.seconds)} من ${minutesWord(e.planned)}`, e.answer].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/* ---------- the session card ---------- */
function HabitLine() {
  const today = useStore((s) => s.habitToday[MEDITATE_HABIT])
  const done = today?.state === 'done' || today?.state === 'pending'
  return (
    <p className="mt-habit">
      <StepIcon id="seat" size={24} className="mt-habit-i" />
      <span>{done ? 'العادة مكتملة اليوم. الدقائق الإضافية تُحفظ في سجل التأمل.' : `تُسجَّل في «${MEDITATE_HABIT_TITLE}»: اليوم ${today?.value ?? 0} من ${minutesWord(MEDITATE_TARGET)}`}</span>
    </p>
  )
}

function SessionCard({ wide, startRef, onStart }: { wide: boolean; startRef: RefObject<HTMLDivElement | null>; onStart: () => void }) {
  const c = useSess((s) => s.meditateChoice)
  const busy = useBusyWith('meditate')
  const { time, pageState } = useMock()
  const isChip = (MEDITATE_MINUTES as readonly number[]).includes(c.minutes)
  const marks = bellMarks(c.minutes, c.bell).map((t) => t / (c.minutes * 60))
  const short = c.minutes <= 5
  // 768: the card's controls column is narrow, so «كل 5 دقائق» would touch its segment's edge
  const bellLayout = useLayout() === 'tablet' ? 'scroll' : 'fill'
  return (
    <section className={cx('mt-hero', wide && 'wide')} aria-labelledby="mt-num">
      <div className="mt-face">
        <StepIcon id="seat" size={40} className="mt-mark" />
        {/* the visible figure and unit are read as they are, after a hidden «مدة الجلسة:» (axe: no
            aria-label on a <p>, which has no role to carry it) */}
        <p className="mt-big" id="mt-num">
          <span className="sr">مدة الجلسة: </span>
          <span className="n ltr">{c.minutes}</span>
          <span className="mt-unit">{` ${unitAfter(c.minutes, 'دقيقة')}`}</span>
        </p>
        <p className="mt-ends">{`تنتهي الساعة ${wallClock(SESSION_CLOCK[time] + c.minutes)}`}</p>
        <StillLine p={0} marks={marks} label={`معاينة الجلسة: ${minutesWord(c.minutes)}، ${BELL_WORD[c.bell]}`} />
      </div>
      <div className="mt-controls">
        <div className="mt-field">
          <p className="mt-lbl" aria-hidden="true">المدة</p>
          <Segmented
            label="المدة بالدقائق"
            options={MEDITATE_MINUTES.map((m) => ({ id: String(m), label: String(m) }))}
            value={isChip ? String(c.minutes) : ''}
            onChange={(id) => sess.setMeditate({ minutes: Number(id) })}
          />
          {pageState === 'empty' && <p className="ss-note"><span className="ss-sug">مقترح</span> {MEDITATE_FIRST_TIP}</p>}
          <Disclosure summary="مدة أخرى" note={`من دقيقة إلى ${minutesWord(MEDITATE_MAX_MINUTES)}`} defaultOpen={!isChip}>
            <MinutesSlider label="مدة أخرى" value={c.minutes} min={MEDITATE_MIN_MINUTES} max={MEDITATE_MAX_MINUTES} hue="bre" onChange={(n) => sess.setMeditate({ minutes: n })} />
          </Disclosure>
        </div>
        {busy && <SessionBusy session={busy} />}
        <div ref={startRef} className="ss-start">
          <Button variant="primary" icon="play" wide disabled={!!busy} onClick={onStart}>{`بدء التأمل ${minutesWord(c.minutes)}`}</Button>
          {busy && <BusyWhy what="بدء التأمل" />}
          <p className="safety">{MEDITATE_SAFETY}</p>
          {pageState === 'offline' && <p className="ss-note">{MEDITATE_OFFLINE}</p>}
        </div>
        <div className="mt-field">
          <p className="mt-lbl" aria-hidden="true">جرس الفاصل</p>
          <Segmented
            label="جرس الفاصل"
            layout={bellLayout}
            options={MEDITATE_BELLS.map((b) => ({ id: b.id, label: b.label, disabled: b.id === 'every5' && short }))}
            value={c.bell}
            onChange={(id) => sess.setMeditate({ bell: id as typeof c.bell })}
          />
          {short && <Why>«كل 5 دقائق» معطّل لجلسة من 5 دقائق أو أقل.</Why>}
          <p className="ss-note">{MEDITATE_BELL_TIP}</p>
        </div>
        <Switch label={MEDITATE_SOUND_LABEL} hint={MEDITATE_SOUND_HINT} stateWord hue="bre" checked={c.sound} onChange={(sound) => { if (sound) bell.unlock(); sess.setMeditate({ sound }) }} />
        <HabitLine />
      </div>
    </section>
  )
}

export default function MeditatePage({ query, setQuery }: PageProps) {
  const layout = useLayout()
  const running = useSess((s) => s.meditate)
  const checkin = useSess((s) => s.meditateCheckin)
  const busy = !!useBusyWith('meditate')
  const w = useMeditateWeek()
  const startRef = useRef<HTMLDivElement>(null)
  const guideOpen = query.howto === '1'

  useEffect(() => { if (running || checkin) navigate('meditate/session') }, [running, checkin])
  // ?demo=fresh: today's meditation not logged yet (0 من 10), silently
  useEffect(() => {
    if (query.demo !== 'fresh') return
    actions.setHabit(MEDITATE_HABIT, { state: 'due', value: 0 })
    setQuery({ demo: undefined })
  }, [query.demo, setQuery])

  const start = () => {
    if (busy) return
    bell.unlock()
    if (guideOpen) setQuery({ howto: undefined })
    if (sess.startMeditate()) navigate('meditate/session')
  }
  const focusStart = () => startRef.current?.querySelector<HTMLElement>('.btn.primary')?.focus()

  const header = (
    <PageHeader
      title="التأمل"
      meta={`آخر 7 أيام: ${w.total} من ${minutesWord(MEDITATE_WEEK_TARGET)}`}
      actions={<Button variant="tonal" icon="info" aria-haspopup="dialog" onClick={() => setQuery({ howto: '1' })}>كيف أتأمل؟</Button>}
    />
  )
  const guide = <MeditateGuide open={guideOpen} onOpenChange={(o) => setQuery({ howto: o ? '1' : undefined })} onStart={start} startDisabled={busy} />

  if (layout === 'phone') {
    return (
      <>
        {header}
        <div className="ss-col">
          <Card hue="bre" className="mt-card"><SessionCard wide={false} startRef={startRef} onStart={start} /></Card>
          <WeekCard onStart={focusStart} />
          <RecentCard />
        </div>
        {guide}
      </>
    )
  }
  return (
    <>
      {header}
      <div className={layout === 'desk' ? 'ss-grid' : 'ss-col'}>
        <Card hue="bre" className="mt-card"><SessionCard wide startRef={startRef} onStart={start} /></Card>
        <div className={layout === 'desk' ? 'ss-col' : 'ss-two'}>
          <WeekCard onStart={focusStart} />
          <RecentCard />
        </div>
      </div>
      {guide}
    </>
  )
}
