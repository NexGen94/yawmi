/* يومية المساء وإغلاق اليوم: the mood first (board), then three short steps, and «إغلاق اليوم» always in
   the sticky glass bar (م3, ع3): closing is possible from step 1 and saves the mood and feelings too.
   «تسجيل المزاج» stays a secondary button inside the mood card. «دقيقة واحدة» is a switch at the end of
   step 1 that hides the three sliders and «تعلّمت», as in the real app. The sliders are unset until
   chosen and say so (ع5). After closing, the form folds into «أُغلق اليوم»: the AI's two lines with
   their sources, what was recorded, and «تعديل الإغلاق» (ع3: no closed card over an open form). */
import { useEffect, useRef, useState } from 'react'
import { DAY_CLOSED_SUMMARY, FEELINGS, MOOD_WORDS, OUTCOMES, TODAY, YESTERDAY_DRAFT } from '@/data/mock'
import { useLiveHabits } from '@/data/habits'
import { ConsentDialog, ConsentNotice, DeeperChips } from '../review-ask-settings/ai'
import '../review-ask-settings/ras.css'
import { actions, getStore, useStore } from '@/data/store'
import { useMock } from '@/mock/state'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import { AiLine, Banner, Button, Card, CardHeader, Chip, Chips, Code, Disclosure, Icon, MoodFaces, Select, Skeleton, Switch, TextArea, TextField, TransitionPanel, countWord } from '@/ui'
import { dayKey, moodSignature, morningAnswers, patchDay, useDayLocal, type EveningDraft, type PriorityState } from './dayState'
import { DAY_LIMITS, EVENING_STEPS, YESTERDAY } from './mock-extra'
import { ShutdownRitual } from './ShutdownRitual'
import { OnThisDay, ScoreSlider, SaveBar, outcomeLabel } from './parts'

const SLIDE = { enter: { x: -24, opacity: 0 }, center: { x: 0, opacity: 1 }, exit: { x: 24, opacity: 0 } }
type Summary = 'loading' | 'ok' | 'offline' | 'error'

export function EveningForm({ step, setStep, held, onHeldDone, closedQuery }: {
  step: number
  setStep: (i: number) => void
  /** yesterday's unsaved words are open on this form: the save is for yesterday */
  held: boolean
  onHeldDone: (saved: boolean) => void
  /** `?closed=1`: open the page on a closed day (for the screen index) */
  closedQuery: boolean
}) {
  const { time, pageState } = useMock()
  const layout = useLayout()
  const today = useStore((s) => s.habitToday)
  const HABITS = useLiveHabits() // (Task 7) the live list: a created habit is an activity too
  const dayClosed = useStore((s) => s.dayClosed)
  const doneCodes = Object.entries(today).filter(([, v]) => v.state === 'done' || v.state === 'pending').map(([k]) => k)
  const key = dayKey(time, pageState)
  const local = useDayLocal(key)
  const e = local.evening
  const [busy, setBusy] = useState(false)
  const [reopened, setReopened] = useState(false)
  const [summary, setSummary] = useState<Summary>('ok')
  // (G4) the closing's AI block needs the ONE shared consent, as in the real app (ClosureAi)
  const aiConsent = useStore((st) => st.aiConsent)
  const [askingConsent, setAskingConsent] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const offline = pageState === 'offline'
  const empty = pageState === 'empty'
  const morningPriorities = empty || local.morningSaved === null ? [] : (JSON.parse(local.morningSaved) as ReturnType<typeof morningAnswers>).priorities
  const activities = (e.activities ?? doneCodes).slice(0, DAY_LIMITS.activities)
  const sig = moodSignature(e.score, e.feelings, e.activities === null ? null : activities)
  const moodDirty = sig !== null && sig !== local.moodLogged

  const update = (p: Partial<EveningDraft>) => patchDay(key, (d) => ({ evening: { ...d.evening, ...p } }))
  const setPrio = (title: string, s: PriorityState) => update({ prio: { ...e.prio, [title]: s } })

  /* deep link to a closed day (the screen index) */
  // (the shell's reset of the day is a layout effect, so it has already run when this one does)
  useEffect(() => {
    if (!closedQuery || getStore().dayClosed) return
    actions.closeDay(local.evening.score ?? undefined, { silent: true })
    setSummary(offline ? 'offline' : pageState === 'error' ? 'error' : 'ok')
  }, [closedQuery, time, pageState])

  const logMood = () => {
    const before = local.moodLogged
    patchDay(key, { moodLogged: sig })
    actions.setMood(e.score)
    actions.toast(offline ? 'سُجّل المزاج على هذا الجهاز' : `سُجّل المزاج: ${e.score} من 5`, { undo: () => patchDay(key, { moodLogged: before }) })
  }

  const askSummary = () => {
    setSummary('loading')
    timer.current = window.setTimeout(() => setSummary(pageState === 'error' ? 'error' : 'ok'), 1100)
  }

  const close = () => {
    if (busy) return
    setBusy(true)
    timer.current = window.setTimeout(() => {
      setBusy(false)
      if (pageState === 'error') { patchDay(key, { line: { kind: 'refused', part: 'evening' } }); return }
      if (held) { onHeldDone(true); return }
      const edit = reopened && getStore().dayClosed
      patchDay(key, { eveningSaved: JSON.stringify(e), moodLogged: sig ?? local.moodLogged, line: { kind: offline ? 'device' : 'sent', part: 'evening' } })
      actions.closeDay(e.score ?? undefined, {
        text: edit ? 'حُفظ تعديل الإغلاق' : offline ? 'أُغلق اليوم على هذا الجهاز، ويُرسل عند عودة الاتصال' : 'أُغلق اليوم، وحُفظ المزاج معه',
        undo: () => { setReopened(true); patchDay(key, { line: { kind: 'undone', part: 'evening' } }) },
      })
      setReopened(false)
      if (offline) setSummary('offline')
      else askSummary()
    }, 500)
  }

  /* ---------- the closed day ---------- */
  if (dayClosed && !reopened && !held) {
    const prios = morningPriorities.map((t) => ({ t, s: e.prio[t] ?? 'open' }))
    return (
      <div className="dy-form">
        <Card as="section" aria-labelledby="closed-h" className="dy-closed" hue="moo">
          <div className="dy-closed-top">
            <span className="tile round t-moo" aria-hidden="true"><Icon name="moon" /></span>
            <div className="grow">
              <h2 id="closed-h">أُغلق اليوم</h2>
              <p className="t-label">{TODAY.dateLong}</p>
              <p className="t-label">{offline || local.line?.kind === 'device' ? 'محفوظ على هذا الجهاز، ويُرسل عند عودة الاتصال' : 'حُفظ المزاج والمشاعر مع الإغلاق'}</p>
            </div>
            <Button variant="tonal" size="m" icon="edit" onClick={() => setReopened(true)}>تعديل الإغلاق</Button>
          </div>
          <section className="dy-ai" aria-label="ملخص اليوم من الذكاء" aria-busy={summary === 'loading' || undefined}>
            {aiConsent && <p className="t-small">رؤية المساء · تقدير</p>}
            {!aiConsent && (<>
              <ConsentNotice onEnable={() => setAskingConsent(true)} />
              <ConsentDialog open={askingConsent} onOpenChange={setAskingConsent} onConsent={(p) => { actions.grantConsent(p); actions.toast('فُعّل الذكاء الاصطناعي') }} />
            </>)}
            {aiConsent && summary === 'loading' && (<><span className="t-small" role="status">جارٍ التحليل</span><Skeleton w="92%" /><Skeleton w="70%" /></>)}
            {aiConsent && summary === 'ok' && (<>{DAY_CLOSED_SUMMARY.lines.map((x, i) => <AiLine key={x} id={`evening-${i}`} text={x} plain={x} from={`يومية اليوم ومزاجك وأرقام عاداتك (${countWord(DAY_CLOSED_SUMMARY.sources, 'مصدر')}).`} />)}
              {/* (G4) the go-deeper question and «أسئلة أخرى», as the real app's closing (DeeperBlock) */}
              <DeeperChips question={DAY_CLOSED_SUMMARY.question} options={DAY_CLOSED_SUMMARY.deeper} /></>)}
            {aiConsent && summary === 'offline' && <p className="t-label">الملخص يُطلب بعد إرسال الإغلاق، عند عودة الاتصال.</p>}
            {aiConsent && summary === 'error' && <Banner tone="err" action={<Button variant="quiet" icon="refresh" onClick={askSummary}>إعادة المحاولة</Button>}>تعذّر التحليل اليوم. اليوم مُغلق ومحفوظ.</Banner>}
          </section>
        </Card>
        <Card as="section" aria-labelledby="rec-h">
          <CardHeader icon="list" hue="ink" id="rec-h" title="ما سُجّل اليوم" level={2} />
          <dl className="dy-dl">
            {e.score !== null && <div><dt>المزاج</dt><dd><span className="n">{e.score}</span> من 5{e.feelings.length > 0 && ` · ${e.feelings.join('، ')}`}</dd></div>}
            {prios.length > 0 && <div><dt>أولويات الصباح</dt><dd>{prios.map((p) => `${p.t} (${p.s === 'done' ? 'منجزة' : p.s === 'moved' ? 'نُقلت إلى الغد' : 'مفتوحة'})`).join('، ')}</dd></div>}
            {e.win.trim() && <div><dt>إنجاز اليوم</dt><dd>{e.win}{e.winOutcome && <> · <Code>{e.winOutcome}</Code></>}</dd></div>}
            {!e.oneMinute && e.learned.trim() && <div><dt>تعلّمت</dt><dd>{e.learned}</dd></div>}
            {e.gratitude.some((g) => g.trim()) && <div><dt>الامتنان</dt><dd>{e.gratitude.filter((g) => g.trim()).join('، ')}</dd></div>}
            {e.note.trim() && <div><dt>اليومية</dt><dd>{e.note}</dd></div>}
            {e.oneMinute && <div><dt>الطريقة</dt><dd>دقيقة واحدة</dd></div>}
          </dl>
        </Card>
      </div>
    )
  }

  /* ---------- the form ---------- */
  const next = step < 2 && (
    <div className="dy-nav">
      {step > 0 && <Button variant="quiet" icon="back" onClick={() => setStep(step - 1)}>السابق</Button>}
      <span className="grow" />
      <Button variant="tonal" onClick={() => setStep(step + 1)}>{`التالي: ${EVENING_STEPS[step + 1].title}`}</Button>
    </div>
  )

  const feelingsFull = e.feelings.length >= DAY_LIMITS.feelings
  const habitsDone = HABITS.filter((h) => activities.includes(h.code))

  const step1 = (
    <div className="dy-stack">
      <Card as="section" aria-labelledby="e-mood">
        <CardHeader icon="smile" hue="moo" id="e-mood" title="كيف كان اليوم؟" sub="للوعي الذاتي" level={2} />
        <MoodFaces value={e.score} onChange={(v) => update({ score: v })} label={`المزاج من 1 (${MOOD_WORDS[0]}) إلى 5 (${MOOD_WORDS[4]})`} />
      </Card>
      <Card as="section" aria-labelledby="e-feel">
        <div className="card-h dy-ch">
          <h2 id="e-feel">المشاعر</h2>
          <span className="sub">{feelingsFull ? `حتى ${DAY_LIMITS.feelings} مشاعر` : 'اختياري، أكثر من واحد'}</span>
        </div>
        <Chips label="المشاعر">
          {FEELINGS.map((f) => {
            const on = e.feelings.includes(f)
            return <Chip key={f} on={on} disabled={!on && feelingsFull} onClick={() => update({ feelings: on ? e.feelings.filter((x) => x !== f) : [...e.feelings, f] })}>{f}</Chip>
          })}
        </Chips>
        <div className="dy-gap" />
        <Disclosure summary="الأنشطة" note={empty ? 'لا عادات لليوم' : `${activities.length} من عادات اليوم المنجزة`} icon="down">
          {empty ? (
            <p className="t-label">لا عادات لليوم. <a className="dy-link" href={hrefOf('habits/new')}>عادة جديدة</a></p>
          ) : (
            <>
              <Chips label="الأنشطة">
                {HABITS.map((h) => {
                  const on = activities.includes(h.code)
                  const full = activities.length >= DAY_LIMITS.activities
                  return <Chip key={h.code} on={on} disabled={!on && full} onClick={() => update({ activities: on ? activities.filter((x) => x !== h.code) : [...activities, h.code] })}>{h.title}</Chip>
                })}
              </Chips>
              {activities.length >= DAY_LIMITS.activities && <p className="t-small">{`حتى ${DAY_LIMITS.activities} نشاطاً`}</p>}
              <span className="sr">{`المختار: ${habitsDone.map((h) => h.title).join('، ')}`}</span>
            </>
          )}
        </Disclosure>
        <div className="dy-row dy-moodlog">
          <Button variant="tonal" size="m" icon="smile" disabled={!moodDirty} onClick={logMood}>تسجيل المزاج</Button>
          <span className="t-small">{e.score === null ? 'يُسجَّل بعد اختيار وجه' : moodDirty ? 'أو يُحفظ مع الإغلاق' : 'سُجّل المزاج'}</span>
        </div>
      </Card>
      <section className="dy-win" aria-labelledby="e-win">
        <h2 id="e-win" className="sr">الإنجاز</h2>
        <TextArea label="إنجاز اليوم" rows={2} maxLength={DAY_LIMITS.win} value={e.win} onChange={(ev) => update({ win: ev.currentTarget.value })} />
        <Select id="e-out" label="الهدف الكبير" value={e.winOutcome} onChange={(ev) => update({ winOutcome: ev.currentTarget.value })}>
          <option value="">بلا هدف كبير</option>
          {OUTCOMES.map((o) => <option key={o.code} value={o.code}>{outcomeLabel(o.code)}</option>)}
        </Select>
      </section>
      <Switch boxed checked={e.oneMinute} onChange={(v) => update({ oneMinute: v })} label="دقيقة واحدة" hint="يُخفي منزلقات الحالة وحقل «تعلّمت»" />
      {next}
    </div>
  )

  const step2 = (
    <div className="dy-stack">
      {!held && (
        <ShutdownRitual
          dayKey={key} priorities={morningPriorities} e={e} setPrio={setPrio} habitsDone={habitsDone.length} empty={empty}
          setGratitude={(line) => update({ gratitude: e.gratitude.map((x, j) => (j === 0 ? line : x)) })}
        />
      )}
      <Card as="section" aria-labelledby="e-prio">
        <CardHeader icon="flag" hue="hab" id="e-prio" title="أولويات الصباح" sub={morningPriorities.length ? 'تأشير المنجز، أو نقله إلى الغد' : undefined} level={2} />
        {morningPriorities.length === 0 ? (
          <div className="dy-empty">
            <p>لا أولويات من الصباح.</p>
            <Button variant="quiet" icon="sun" to="day/morning">كتابة أولويات الصباح</Button>
          </div>
        ) : (
          <div className="dy-prios">
            {morningPriorities.map((t) => {
              const s = e.prio[t] ?? 'open'
              const ds = s === 'done' ? 'done' : s === 'moved' ? 'skipped' : 'due'
              return (
                <div key={t} className="hrow t-hab" data-state={ds}>
                  <span className="htile" aria-hidden="true"><Icon name="flag" /></span>
                  <span className="htext">
                    <span className="htitle">{t}</span>
                    <span className="hsub">{s === 'done' ? 'منجزة' : s === 'moved' ? 'نُقلت إلى الغد' : 'مفتوحة'}</span>
                  </span>
                  <span className="acts">
                    <button type="button" className="hact" aria-pressed={s === 'moved'} onClick={() => setPrio(t, s === 'moved' ? 'open' : 'moved')} aria-label={`${s === 'moved' ? 'إلغاء النقل' : 'نقل للغد'}: ${t}`}>{s === 'moved' ? 'إلغاء النقل' : 'نقل للغد'}</button>
                    {s !== 'moved' && (
                      <button type="button" className="hcheck" aria-pressed={s === 'done'} aria-label={`${s === 'done' ? 'إلغاء تأشير' : 'تأشير'}: ${t}`} onClick={() => setPrio(t, s === 'done' ? 'open' : 'done')}>
                        <span><Icon name="check" /></span>
                      </button>
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </Card>
      {e.oneMinute ? (
        <p className="dy-onemin t-label">«دقيقة واحدة» مفعّلة: منزلقات الحالة و«تعلّمت» مخفية، ولا يُسجَّل منها شيء.</p>
      ) : (
        <>
          <Card as="section" aria-labelledby="e-state">
            <CardHeader icon="pulse" hue="bre" id="e-state" title="الحالة اليوم" sub="اختياري · ما لم يُحدَّد لا يُسجَّل" level={2} />
            <div className="dy-scores">
              <ScoreSlider label="الهدوء" low="قليل" high="كثير" value={e.calm} onChange={(v) => update({ calm: v })} />
              <ScoreSlider label="التشتت" low="قليل" high="كثير" value={e.distraction} onChange={(v) => update({ distraction: v })} />
              <ScoreSlider label="الحضور" low="قليل" high="كثير" value={e.presence} onChange={(v) => update({ presence: v })} />
            </div>
          </Card>
          <Card as="section" aria-labelledby="e-learn">
            <CardHeader icon="book" hue="foc" id="e-learn" title="تعلّمت" sub="اختياري" level={2} />
            <TextArea label="ما تعلّمته اليوم" rows={3} maxLength={DAY_LIMITS.learned} value={e.learned} onChange={(ev) => update({ learned: ev.currentTarget.value })} />
          </Card>
        </>
      )}
      {next}
    </div>
  )

  const noteCard = (
    <Card as="section" aria-labelledby="e-note">
      <CardHeader icon="pen" hue="moo" id="e-note" title="اليومية" sub={held ? `نص ${YESTERDAY.label}` : 'اختياري'} level={2} />
      <TextArea
        label="نص حر"
        hint="يبقى مسودة على هذا الجهاز حتى يُرسل"
        rows={layout === 'phone' ? 6 : 8}
        maxLength={DAY_LIMITS.note}
        value={held && e.note === '' ? YESTERDAY_DRAFT : e.note}
        onChange={(ev) => update({ note: ev.currentTarget.value })}
      />
    </Card>
  )
  const step3 = (
    <div className="dy-stack">
      {held && noteCard}
      <Card as="section" aria-labelledby="e-grat">
        <CardHeader icon="heart" hue="moo" id="e-grat" title="الامتنان" sub="اختياري، حتى ثلاثة أسطر" level={2} />
        <div className="dy-fields">
          {e.gratitude.map((g, i) => (
            <TextField key={i} label={`الامتنان ${i + 1}`} value={g} maxLength={DAY_LIMITS.gratitude} onChange={(ev) => update({ gratitude: e.gratitude.map((x, j) => (j === i ? ev.currentTarget.value : x)) })} />
          ))}
        </div>
      </Card>
      {!empty && !held && <OnThisDay />}
      {!held && noteCard}
      <div className="dy-nav"><Button variant="quiet" icon="back" onClick={() => setStep(1)}>السابق</Button></div>
    </div>
  )

  const l = local.line?.part === 'evening' ? local.line : null
  let line
  if (l?.kind === 'refused') line = <><span className="dy-err">تعذّر الإغلاق · لم يستجب الخادم · النص محفوظ على الجهاز</span><button type="button" className="btn quiet sm" onClick={close}>إعادة المحاولة</button></>
  else if (l?.kind === 'undone') line = <span>أُلغي الإغلاق، والنص باقٍ مسودة</span>
  else if (held) line = <span>{`يُحفظ ليوم ${YESTERDAY.label}`}</span>
  else line = <span>{e.score === null ? 'المزاج غير محدَّد، ويُغلق اليوم بدونه' : 'يحفظ المزاج والمشاعر أيضاً'}</span>

  return (
    <div className="dy-form">
      {reopened && dayClosed && <Banner tone="info">اليوم مُغلق. التعديل يُحفظ بـ«حفظ التعديل».</Banner>}
      <TransitionPanel activeIndex={step} variants={SLIDE} transition={{ duration: 0.22, ease: 'easeOut' }}>{[<div key="1">{step1}</div>, <div key="2">{step2}</div>, <div key="3">{step3}</div>]}</TransitionPanel>
      <SaveBar line={line}>
        {held ? (
          <Button variant="primary" icon="check" wide loading={busy} onClick={close}>{`حفظه ليوم ${YESTERDAY.short}`}</Button>
        ) : (
          <Button variant="primary" icon="moon" wide loading={busy} onClick={close}>{reopened && dayClosed ? 'حفظ التعديل' : 'إغلاق اليوم'}</Button>
        )}
      </SaveBar>
    </div>
  )
}
