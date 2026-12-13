/* الإغلاق الهادئ: ثلاث لمسات قصيرة قبل «إغلاق اليوم»: ما أُنجز، ثم ما ينتقل إلى الغد، ثم سطر امتنان.
   يعمل على حقول يومية المساء نفسها (حالة أولويات الصباح «منجزة» و«نُقلت إلى الغد»، وأول سطر امتنان)،
   فما يُلمس هنا يظهر في بطاقاتها أدناه وفي ملخص الإغلاق، وكل خطوة قابلة للتخطّي، والطقس كله كذلك.
   لا يغلق اليوم بنفسه: الزر الواحد يبقى في لوح الحفظ. ما لم يُنقل يبقى مفتوحاً بلا حساب ولا لوم. */
import { useMemo } from 'react'
import { TODAY } from '@/data/mock'
import { actions } from '@/data/store'
import { dayFromToday, todayTasks, useAllTasks } from '@/data/tasks'
import { Button, Card, CardHeader, Icon, TextField, cx } from '@/ui'
import { MONTHS, WEEKDAYS } from '@/ui/words'
import type { DayKey, EveningDraft, PriorityState } from './dayState'
import { RitualStepper } from './RitualStepper'
import { DAY_LIMITS, SHUTDOWN_STEPS } from './mock-extra'
import { eveningRitual, type EveningRitual } from './ritual'
import './ritual.css'

const tomorrowLabel = (() => {
  const iso = dayFromToday(1)
  const wd = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).getUTCDay()
  return `${WEEKDAYS[wd]} ${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`
})()

export function ShutdownRitual({ dayKey, priorities, e, setPrio, setGratitude, habitsDone, empty }: {
  dayKey: DayKey
  /** the morning's priorities (their titles) */
  priorities: string[]
  e: EveningDraft
  setPrio: (title: string, s: PriorityState) => void
  /** the first gratitude line of the form */
  setGratitude: (line: string) => void
  habitsDone: number
  empty: boolean
}) {
  const r = eveningRitual.use(dayKey)
  const tasks = useAllTasks()
  const set = (p: Partial<EveningRitual> | ((s: EveningRitual) => Partial<EveningRitual>)) => eveningRitual.patch(dayKey, p)
  const stage = r.stage

  const doneTasks = useMemo(() => (empty ? [] : tasks.filter((t) => t.done && t.doneAt === TODAY.iso)), [tasks, empty])
  const openTasks = useMemo(() => (empty ? [] : todayTasks(tasks)), [tasks, empty])
  const prios = priorities.map((t) => ({ t, s: e.prio[t] ?? 'open' as PriorityState }))
  const doneCount = prios.filter((p) => p.s === 'done').length + doneTasks.length
  const movedPrio = prios.filter((p) => p.s === 'moved').length
  const movedTasks = openTasks.filter((t) => r.tomorrow.includes(t.id)).length
  const movedCount = movedPrio + movedTasks

  const go = (n: 0 | 1 | 2) => set({ stage: n })
  const advance = (skip: boolean) => set((s) => ({
    skipped: s.skipped.map((x, k) => (k === s.stage ? skip : x)) as EveningRitual['skipped'],
    ...(s.stage < 2 ? { stage: (s.stage + 1) as 1 | 2 } : { mode: 'done' as const }),
  }))

  const moveTask = (id: string, title: string) => {
    const on = r.tomorrow.includes(id)
    const before = r.tomorrow
    set({ tomorrow: on ? before.filter((x) => x !== id) : [...before, id] })
    if (!on) actions.toast(`«${title}» تنتظر في الغد`, { undo: () => set({ tomorrow: before }) })
  }
  const movePrio = (t: string, s: PriorityState) => {
    const next: PriorityState = s === 'moved' ? 'open' : 'moved'
    setPrio(t, next)
    if (next === 'moved') actions.toast(`«${t}» تنتظر في الغد`, { undo: () => setPrio(t, 'open') })
  }

  if (r.mode === 'skipped') {
    return (
      <Card as="section" aria-labelledby="sd-h" className="rit rit-folded">
        <div className="rit-fold">
          <span className="tile t-moo" aria-hidden="true"><Icon name="moon" /></span>
          <div className="grow">
            <h2 id="sd-h">الإغلاق الهادئ</h2>
            <p className="t-label">تُرك اليوم، وبطاقات المساء أدناه تكفي.</p>
          </div>
          <Button variant="tonal" size="m" icon="play" onClick={() => set({ mode: 'open', stage: 0 })}>بدء الإغلاق الهادئ</Button>
        </div>
      </Card>
    )
  }
  if (r.mode === 'done') {
    return (
      <Card as="section" aria-labelledby="sd-h" className="rit rit-folded" hue="moo">
        <div className="rit-fold">
          <span className="tile t-hab" aria-hidden="true"><Icon name="check" /></span>
          <div className="grow">
            <h2 id="sd-h">اكتمل الإغلاق الهادئ</h2>
            <p className="t-label" role="status">
              أُنجز <span className="n">{doneCount}</span> · ينتقل إلى الغد <span className="n">{movedCount}</span>{e.gratitude[0]?.trim() ? ' · وسطر امتنان' : ''}. يبقى زر «إغلاق اليوم» لحفظ اليوم.
            </p>
          </div>
          <Button variant="quiet" size="m" icon="edit" onClick={() => set({ mode: 'open', stage: 0 })}>إعادة النظر</Button>
        </div>
      </Card>
    )
  }

  const done = (
    <div className="rit-body">
      <ul className="rit-done-list" aria-label="ما أُنجز اليوم">
        {prios.map(({ t, s }) => (
          <li key={`p-${t}`} className="rit-done-row">
            <span className={cx('rit-tick', s !== 'done' && 'open')} aria-hidden="true">{s === 'done' ? <Icon name="check" size="s" /> : <Icon name="flag" size="xs" />}</span>
            <span className="rit-rt"><span className="rit-title">{t}</span><span className="rit-sub">{s === 'done' ? 'أولوية منجزة' : s === 'moved' ? 'أولوية تنتظر في الغد' : 'أولوية مفتوحة'}</span></span>
            {s !== 'moved' && (
              <button type="button" className="rit-toggle" aria-pressed={s === 'done'} aria-label={`${s === 'done' ? 'إلغاء تأشير' : 'تأشير كمنجزة'}: ${t}`} onClick={() => setPrio(t, s === 'done' ? 'open' : 'done')}>
                {s === 'done' ? <><Icon name="check" size="xs" />منجزة</> : 'تأشير كمنجزة'}
              </button>
            )}
          </li>
        ))}
        {doneTasks.map((t) => (
          <li key={t.id} className="rit-done-row">
            <span className="rit-tick" aria-hidden="true"><Icon name="check" size="s" /></span>
            <span className="rit-rt"><span className="rit-title">{t.title}</span><span className="rit-sub">مهمة منجزة</span></span>
            <span />
          </li>
        ))}
        {habitsDone > 0 && (
          <li className="rit-done-row">
            <span className="rit-tick" aria-hidden="true"><Icon name="flame" size="s" /></span>
            <span className="rit-rt"><span className="rit-title"><span className="n">{habitsDone}</span> من عادات اليوم</span><span className="rit-sub">مسجَّلة في الأنشطة</span></span>
            <span />
          </li>
        )}
      </ul>
      {prios.length === 0 && doneTasks.length === 0 && habitsDone === 0 && (
        <div className="rit-none"><p>لا شيء مؤشَّر بعد. يوم هادئ يُعدّ يوماً، ويمكن الاكتفاء بما جرى.</p></div>
      )}
      <p className="rit-total" role="status">أُنجز اليوم: <b className="n">{doneCount}</b> {doneCount === 1 ? 'بند' : 'بنود'}</p>
    </div>
  )

  const openPrios = prios.filter((p) => p.s !== 'done')
  const tomorrow = (
    <div className="rit-body">
      {openPrios.length === 0 && openTasks.length === 0 ? (
        <div className="rit-none"><p>لا شيء مفتوح. اليوم خفيف، والغد يبدأ نظيفاً.</p></div>
      ) : (
        <ul className="rit-done-list" aria-label="ما بقي مفتوحاً">
          {openPrios.map(({ t, s }) => (
            <li key={`p-${t}`} className="rit-done-row">
              <span className="rit-tick open" aria-hidden="true"><Icon name="flag" size="xs" /></span>
              <span className="rit-rt"><span className="rit-title">{t}</span><span className="rit-sub">أولوية الصباح</span></span>
              <button type="button" className="rit-toggle" aria-pressed={s === 'moved'} aria-label={`${s === 'moved' ? 'إلغاء النقل' : 'نقل إلى الغد'}: ${t}`} onClick={() => movePrio(t, s)}>
                {s === 'moved' ? <><Icon name="check" size="xs" />إلى الغد</> : 'إلى الغد'}
              </button>
            </li>
          ))}
          {openTasks.map((t) => {
            const on = r.tomorrow.includes(t.id)
            return (
              <li key={t.id} className="rit-done-row">
                <span className="rit-tick open" aria-hidden="true"><Icon name="tasks" size="xs" /></span>
                <span className="rit-rt"><span className="rit-title">{t.title}</span><span className="rit-sub">مهمة مستحقة اليوم</span></span>
                <button type="button" className="rit-toggle" aria-pressed={on} aria-label={`${on ? 'إلغاء النقل' : 'نقل إلى الغد'}: ${t.title}`} onClick={() => moveTask(t.id, t.title)}>
                  {on ? <><Icon name="check" size="xs" />إلى الغد</> : 'إلى الغد'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <p className="rit-total" role="status">
        {movedCount ? <>ينتقل إلى {tomorrowLabel}: <b className="n">{movedCount}</b> {movedCount === 1 ? 'بند' : 'بنود'}.</> : <>لا شيء منقول إلى {tomorrowLabel} بعد.</>} وما لم يُنقل يبقى مفتوحاً.
      </p>
    </div>
  )

  const gratitude = (
    <div className="rit-body">
      <TextField label="سطر امتنان لليوم" hint="سطر واحد يكفي، ويظهر في خطوة الامتنان أيضاً" value={e.gratitude[0] ?? ''} maxLength={DAY_LIMITS.gratitude} onChange={(ev) => setGratitude(ev.currentTarget.value)} />
      <p className="rit-closing"><Icon name="moon" />حين تكتمل اللمسات الثلاث، يبقى زر «إغلاق اليوم» أدناه لحفظ اليوم.</p>
    </div>
  )

  const panels = [done, tomorrow, gratitude]
  const last = stage === 2
  return (
    <Card as="section" aria-labelledby="sd-h" className="rit">
      <CardHeader
        icon="moon" hue="moo" id="sd-h" title="الإغلاق الهادئ" sub="ثلاث لمسات قصيرة، وكل لمسة يمكن تخطّيها" level={2}
        end={<Button variant="quiet" size="m" onClick={() => set({ mode: 'skipped' })}>تخطّي الإغلاق الهادئ</Button>}
      />
      <RitualStepper steps={SHUTDOWN_STEPS} stage={stage} skipped={r.skipped} onGo={go} label="خطوات الإغلاق الهادئ" />
      <h3 className="rit-h" id={`sd-step-${stage}`}>{SHUTDOWN_STEPS[stage].title}</h3>
      <div role="group" aria-labelledby={`sd-step-${stage}`}>{panels[stage]}</div>
      <div className="rit-nav">
        {stage > 0 && <Button variant="quiet" size="m" icon="back" onClick={() => go((stage - 1) as 0 | 1)}>السابق</Button>}
        <span className="grow" />
        <Button variant="quiet" size="m" onClick={() => advance(true)}>تخطّي هذه الخطوة</Button>
        <Button variant="tonal" size="m" icon={last ? 'check' : undefined} onClick={() => advance(false)}>{last ? 'إنهاء اللمسات' : `التالي: ${SHUTDOWN_STEPS[stage + 1].short}`}</Button>
      </div>
      <span className="sr" aria-live="polite">{`الخطوة ${stage + 1} من 3: ${SHUTDOWN_STEPS[stage].title}`}</span>
    </Card>
  )
}
