/* طقس التخطيط الصباحي: ثلاث خطوات موجّهة داخل يومية الصباح (لا بديلاً عنها):
   اختيار ما يدخل اليوم، ثم تقدير المدة لكل بند، ثم مراجعة الحمل (الدقائق المخططة مقابل المتاحة).
   كل خطوة قابلة للتخطّي، والطقس كله كذلك. فوق 100% تظهر جملة هادئة تقترح نقل بند إلى الغد، بلا لوم:
   الحمل أكبر من الوقت، لا شخص قصّر. الحالة كلها محاكاة (ritual.ts)، وتبقى الأولويات في بطاقتها كما هي. */
import { useMemo } from 'react'
import { actions } from '@/data/store'
import { useAllTasks } from '@/data/tasks'
import { Button, Card, CardHeader, Chip, Chips, Icon, cx } from '@/ui'
import type { DayKey, Slot } from './dayState'
import { lenOf, lenSpoken } from './fmt'
import { RitualStepper } from './RitualStepper'
import { AVAILABLE_OPTIONS, ESTIMATE, RITUAL_STEPS } from './mock-extra'
import {
  LOAD_WORD, PLAN_GROUPS, buildPlanItems, inDefault, isChosen, loadTone, morningRitual, suggestMove, viewOf,
  type MorningRitual as State, type PlanItem, type PlanView,
} from './ritual'
import './ritual.css'

const TONE_ICON = { light: 'leaf', ok: 'check', full: 'check', over: 'alert' } as const

/** The load as one bar: the planned minutes against the available ones, and what passes them hatched.
 *  Said in words and an icon as well, never by colour alone. */
export function LoadMeter({ v }: { v: PlanView }) {
  const tone = loadTone(v.pct)
  const scale = Math.max(v.planned, v.available, 1)
  const fill = (Math.min(v.planned, v.available) / scale) * 100
  const over = (v.over / scale) * 100
  const mark = (v.available / scale) * 100
  const text = v.over > 0
    ? `${v.pct}%: المخطط ${lenSpoken(v.planned)} من ${lenSpoken(v.available)} متاحة، والزيادة ${lenSpoken(v.over)}`
    : `${v.pct}%: المخطط ${lenSpoken(v.planned)} من ${lenSpoken(v.available)} متاحة`
  return (
    <div className="rit-meter" data-tone={tone}>
      <div className="rit-mhead">
        <span className="rit-pct n" aria-hidden="true">{v.pct}%</span>
        <span className="rit-word"><Icon name={TONE_ICON[tone]} size="s" />{LOAD_WORD[tone]}</span>
      </div>
      <div className="rit-track" role="meter" aria-label="حمل اليوم" aria-valuemin={0} aria-valuemax={scale} aria-valuenow={v.planned} aria-valuetext={text}>
        <i className="rit-fill" style={{ inlineSize: `${fill}%` }} />
        {v.over > 0 && <i className="rit-over" style={{ inlineSize: `${over}%`, insetInlineStart: `${fill}%` }} />}
        {v.over > 0 && <i className="rit-mark" style={{ insetInlineStart: `${mark}%` }} />}
      </div>
      <p className="rit-mlegend">
        <span>المخطط <b className="n">{lenOf(v.planned)}</b></span>
        <span>المتاح <b className="n">{lenOf(v.available)}</b></span>
        {v.over > 0 && <span className="rit-mover">فوق المتاح <b className="n">{lenOf(v.over)}</b></span>}
      </p>
    </div>
  )
}

export function MorningRitual({ dayKey, slots, empty, onAdopt }: {
  dayKey: DayKey
  slots: Slot[]
  /** a first day: nothing to offer yet */
  empty: boolean
  /** puts titles into the free priority slots (the form owns them); gives back the slots it filled */
  onAdopt: (titles: string[]) => number[]
}) {
  const r = morningRitual.use(dayKey)
  const tasks = useAllTasks()
  const items = useMemo(() => buildPlanItems(slots, tasks, empty), [slots, tasks, empty])
  const v = viewOf(r, items)
  const set = (p: Partial<State> | ((s: State) => Partial<State>)) => morningRitual.patch(dayKey, p)
  const stage = r.stage

  const toggle = (i: PlanItem) => set((s) => {
    const on = isChosen(s, i)
    const moved = s.moved.filter((x) => x !== i.id)
    if (inDefault(i)) return { moved, removed: on ? [...s.removed, i.id] : s.removed.filter((x) => x !== i.id) }
    return { moved, added: on ? s.added.filter((x) => x !== i.id) : [...s.added, i.id] }
  })
  const setMinutes = (i: PlanItem, n: number) => set((s) => ({ est: { ...s.est, [i.id]: Math.min(ESTIMATE.max, Math.max(ESTIMATE.min, n)) } }))
  const go = (n: 0 | 1 | 2) => set({ stage: n })
  const next = () => set((s) => ({ skipped: s.skipped.map((x, k) => (k === s.stage ? false : x)) as State['skipped'], ...(s.stage < 2 ? { stage: (s.stage + 1) as 1 | 2 } : { mode: 'done' as const }) }))
  const skipStep = () => set((s) => ({ skipped: s.skipped.map((x, k) => (k === s.stage ? true : x)) as State['skipped'], ...(s.stage < 2 ? { stage: (s.stage + 1) as 1 | 2 } : { mode: 'done' as const }) }))

  const move = (i: PlanItem) => {
    const before = r.moved
    set({ moved: [...before, i.id] })
    actions.toast(`نُقل «${i.title}» إلى الغد`, { undo: () => set({ moved: before }) })
  }

  /* the collapsed forms: skipped and done */
  if (r.mode === 'skipped') {
    return (
      <Card as="section" aria-labelledby="mr-h" className="rit rit-folded">
        <div className="rit-fold">
          <span className="tile t-foc" aria-hidden="true"><Icon name="layers" /></span>
          <div className="grow">
            <h2 id="mr-h">طقس التخطيط</h2>
            <p className="t-label">تُرك اليوم، والأولويات أدناه تكفي لليوم.</p>
          </div>
          <Button variant="tonal" size="m" icon="play" onClick={() => set({ mode: 'open', stage: 0 })}>بدء الطقس</Button>
        </div>
      </Card>
    )
  }
  if (r.mode === 'done') {
    const word = LOAD_WORD[loadTone(v.pct)]
    return (
      <Card as="section" aria-labelledby="mr-h" className="rit rit-folded" hue="foc">
        <div className="rit-fold">
          <span className="tile t-hab" aria-hidden="true"><Icon name="check" /></span>
          <div className="grow">
            <h2 id="mr-h">طقس التخطيط مكتمل</h2>
            <p className="t-label" role="status">
              <span className="n">{v.chosen.length}</span> بنود · <span className="n">{lenOf(v.planned)}</span> من <span className="n">{lenOf(v.available)}</span> · الحمل {word}
            </p>
          </div>
          <Button variant="quiet" size="m" icon="edit" onClick={() => set({ mode: 'open', stage: 2 })}>إعادة النظر</Button>
        </div>
      </Card>
    )
  }

  /* ---------- the three steps ---------- */
  const stepper = <RitualStepper steps={RITUAL_STEPS} stage={stage} skipped={r.skipped} onGo={go} label="خطوات طقس التخطيط" />

  const pick = (
    <div className="rit-body">
      {items.length === 0 ? (
        <div className="rit-none"><p>لا بنود مقترحة بعد. تظهر هنا المهام المستحقة والعادات بعد أول أيام التسجيل، وتكفي الأولويات في البطاقة أدناه.</p></div>
      ) : (
        PLAN_GROUPS.map((g) => {
          const list = items.filter((i) => i.kind === g.kind)
          if (!list.length) return null
          return (
            <fieldset key={g.kind} className="rit-group">
              <legend>{g.title}</legend>
              <ul>
                {list.map((i) => {
                  const on = isChosen(r, i)
                  const movedOn = r.moved.includes(i.id)
                  return (
                    <li key={i.id}>
                      <label className={cx('rit-row', on && 'on')}>
                        <input type="checkbox" className="rit-cb" checked={on} onChange={() => toggle(i)} />
                        <span className="rit-box" aria-hidden="true"><Icon name="check" size="s" /></span>
                        <span className="rit-rt">
                          <span className="rit-title">{i.title}</span>
                          <span className="rit-sub">{movedOn ? 'نُقل إلى الغد' : i.sub}</span>
                        </span>
                        <span className="rit-len n" aria-label={lenSpoken(v.minutes(i))}>{lenOf(v.minutes(i))}</span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </fieldset>
          )
        })
      )}
      <p className="rit-total" role="status">
        المختار: <b className="n">{v.chosen.length}</b> بنود · <b className="n">{lenOf(v.planned)}</b>
      </p>
    </div>
  )

  const estimate = (
    <div className="rit-body">
      {v.chosen.length === 0 ? (
        <div className="rit-none"><p>لا بنود مختارة. يمكن الرجوع إلى الخطوة الأولى، أو المضي إلى مراجعة الحمل.</p><Button variant="tonal" size="m" icon="back" onClick={() => go(0)}>اختيار البنود</Button></div>
      ) : (
        <ul className="rit-est-list" aria-label="مدة كل بند">
          {v.chosen.map((i) => {
            const m = v.minutes(i)
            return (
              <li key={i.id} className="rit-est">
                <span className="rit-rt">
                  <span className="rit-title">{i.title}</span>
                  <span className="rit-sub">{i.sub}</span>
                </span>
                <span className="rit-stepper" role="group" aria-label={`مدة: ${i.title}`}>
                  <button type="button" className="rit-sb" aria-label={`إنقاص ${ESTIMATE.step} دقائق من: ${i.title}`} disabled={m <= ESTIMATE.min} onClick={() => setMinutes(i, m - ESTIMATE.step)}><Icon name="dash" size="s" /></button>
                  <output className="rit-sv n" aria-label={lenSpoken(m)}>{lenOf(m)}</output>
                  <button type="button" className="rit-sb" aria-label={`زيادة ${ESTIMATE.step} دقائق إلى: ${i.title}`} disabled={m >= ESTIMATE.max} onClick={() => setMinutes(i, m + ESTIMATE.step)}><Icon name="plus" size="s" /></button>
                </span>
              </li>
            )
          })}
        </ul>
      )}
      <p className="rit-total" role="status">المجموع: <b className="n">{lenOf(v.planned)}</b></p>
    </div>
  )

  const suggestion = suggestMove(v)
  const adoptable = v.chosen.filter((i) => i.kind !== 'priority' && i.kind !== 'habit')
  const freeSlots = slots.filter((s) => s.mode === 'own' && !s.title.trim()).length
  const adoptN = Math.min(freeSlots, adoptable.length)
  const adopt = () => {
    const take = adoptable.slice(0, adoptN)
    const idx = onAdopt(take.map((i) => i.title))
    if (!idx.length) return
    set((s) => ({
      est: { ...s.est, ...Object.fromEntries(idx.map((slot, k) => [`p:${slot}`, v.minutes(take[k])])) },
      removed: s.removed.filter((x) => !idx.some((slot) => x === `p:${slot}`)),
    }))
  }
  const movedItems = items.filter((i) => r.moved.includes(i.id))

  const review = (
    <div className="rit-body">
      <LoadMeter v={v} />
      {v.chosen.length === 0 && <p className="t-label">لا بنود مختارة بعد، فالحمل صفر. الأولويات في البطاقة أدناه تكفي لبدء اليوم.</p>}
      {suggestion && (
        <div className="rit-suggest" role="status">
          <Icon name="info" />
          <p>الخطة أكبر من الوقت المتاح بنحو <b className="n">{lenOf(v.over)}</b>. يمكن نقل «{suggestion.title}» إلى الغد ليبقى اليوم مريحاً، أو تبقى الخطة كما هي.</p>
          <Button variant="tonal" size="m" icon="cal" onClick={() => move(suggestion)}>{`نقل إلى الغد · ${lenOf(v.minutes(suggestion))}`}</Button>
        </div>
      )}
      <div className="rit-avail">
        <Chips label="الوقت المتاح اليوم">
          {AVAILABLE_OPTIONS.map((n) => <Chip key={n} on={v.available === n} onClick={() => set({ available: n })}>{lenOf(n)}</Chip>)}
        </Chips>
        <p className="t-small">الوقت المتاح: ما يبقى بعد العمل والوجبات والراحة. يمكن تغييره بحسب اليوم.</p>
      </div>
      {movedItems.length > 0 && (
        <section className="rit-moved" aria-label="بنود تنتظر في الغد">
          <h4>تنتظر في الغد</h4>
          <ul>
            {movedItems.map((i) => (
              <li key={i.id}>
                <span className="grow">{i.title} <span className="n t-small">{lenOf(v.minutes(i))}</span></span>
                <Button variant="quiet" size="m" icon="undo" onClick={() => set((s) => ({ moved: s.moved.filter((x) => x !== i.id) }))} aria-label={`إعادة إلى اليوم: ${i.title}`}>إعادة إلى اليوم</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {adoptN > 0 && (
        <div className="rit-adopt">
          <p className="t-small">أولويات الصباح فيها مكان فارغ، ويمكن ملؤه من البنود المختارة.</p>
          <Button variant="tonal" size="m" icon="flag" onClick={adopt}>{adoptN === 1 ? 'اعتماد بند كأولوية' : `اعتماد ${adoptN} بنود كأولويات`}</Button>
        </div>
      )}
    </div>
  )

  const panels = [pick, estimate, review]
  const last = stage === 2
  return (
    <Card as="section" aria-labelledby="mr-h" className="rit">
      <CardHeader
        icon="layers" hue="foc" id="mr-h" title="طقس التخطيط" sub="ثلاث خطوات قصيرة، وكل خطوة يمكن تخطّيها" level={2}
        end={<Button variant="quiet" size="m" onClick={() => set({ mode: 'skipped' })}>تخطّي الطقس</Button>}
      />
      {stepper}
      <h3 className="rit-h" id={`mr-step-${stage}`}>{RITUAL_STEPS[stage].title}</h3>
      <div role="group" aria-labelledby={`mr-step-${stage}`}>{panels[stage]}</div>
      <div className="rit-nav">
        {stage > 0 && <Button variant="quiet" size="m" icon="back" onClick={() => go((stage - 1) as 0 | 1)}>السابق</Button>}
        <span className="grow" />
        <Button variant="quiet" size="m" onClick={skipStep}>تخطّي هذه الخطوة</Button>
        <Button variant="tonal" size="m" icon={last ? 'check' : undefined} onClick={next}>{last ? 'إنهاء الطقس' : `التالي: ${RITUAL_STEPS[stage + 1].short}`}</Button>
      </div>
      <span className="sr" aria-live="polite">{`الخطوة ${stage + 1} من 3: ${RITUAL_STEPS[stage].title}`}</span>
    </Card>
  )
}
