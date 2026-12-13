/* تفاصيل الهدف (#goals/:ref): an outcome (O4), a goal (g-o4-1) or a milestone (m-o4-u3).
   02-ia §2.2 and §4: the breadcrumbs (level 3), then the head with its three facts (the figure, the
   deadline, the state in a word), the ONE primary «عادة من هذا الهدف» (the habit editor on a draft
   for this goal) beside «بدء تركيز», and the start of the pace: two lines, required against actual,
   the gap as a number and a word (the idea of direction C, drawn in «بلّور الليل»). Then the
   milestones (each editable), «تحت هذا الهدف» (features round N4: the habits, logged from here, and
   the tasks in one card with its filter, «إضافة» and «تعديل»: UnderGoal.tsx), the indicator with its
   dialog, and the log of edits with «معلّق · بانتظار المزامنة». A goal's header also has the quiet
   «تثبيت في الرئيسية». An outcome's head has its domain as an editable field (one of the four or «بلا
   مجال», the owner's decision of 2026-11-16): pending, logged and undoable like the other fields. */
import { type ReactNode } from 'react'
import { PACE_HUE, type Goal, type Outcome } from '@/data/mock'
import { useLayout } from '@/mock/layout'
import { hrefOf } from '@/router/router'
import type { PageProps } from '@/router/types'
import { PageHeader } from '@/shell'
import { Button, Card, CardHeader, Icon, Ring, Skeleton, StateFrame, usePageState } from '@/ui'
import { actions } from '@/data/store'
import { OutcomeName, PendingTag, StatusWord } from './bits'
import { EditLogCard, EditValue, IndicatorCard, MilestonesCard, PaceCard } from './detail-parts'
import { ContributionsCard, MilestoneStepper } from './hierarchy'
import { UnderGoalCard, newHabitHref } from './UnderGoal'
import { GOAL_STATUS_WORDS } from './mock-extra'
import {
  allMilestones, dayLabel, goalActions, goalsWord, goalOf, goalPace, goalsOf, habitsOfGoal, habitsOfOutcome, outcomeOf, pendingOf, useGoals, type Edit,
} from './model'
import { tasksOfGoal, useTasks } from '@/data/tasks'
import { DOMAIN_CHOICES, domainTitleOf, useDomains } from '@/data/domains'
import { linkActions, useLinks } from '@/data/links'
import './goals.css'

type Target =
  | { kind: 'outcome'; o: Outcome }
  | { kind: 'goal'; g: Goal; o: Outcome }
  | { kind: 'milestone'; id: string; g: Goal; o: Outcome }

function resolve(ref: string, msIds: Set<string>, msGoal: (id: string) => string | undefined): Target | null {
  const o = outcomeOf(ref.toUpperCase())
  if (o) return { kind: 'outcome', o }
  const g = goalOf(ref)
  if (g) return { kind: 'goal', g, o: outcomeOf(g.outcome)! }
  if (msIds.has(ref)) {
    const gg = goalOf(msGoal(ref)!)!
    return { kind: 'milestone', id: ref, g: gg, o: outcomeOf(gg.outcome)! }
  }
  return null
}

function DetailSkeleton({ desk }: { desk: boolean }) {
  return (
    <div className={desk ? 'gl-dgrid' : 'gl-dcol'}>
      <div className="gl-dcol"><Skeleton card h={190} shape="card" /><Skeleton card h={260} shape="card" /></div>
      <div className="gl-dcol"><Skeleton card h={300} shape="card" /><Skeleton card h={180} shape="card" /></div>
    </div>
  )
}

/** The head card: the figure in a ring, the measure, the state in a word, and the goal's own fields. */
function HeroCard({ t }: { t: Target }) {
  const ring = useLayout() === 'phone' ? 92 : 112
  const offline = usePageState() === 'offline'
  const status = useGoals((s) => (t.kind === 'goal' ? s.goalStatus[t.g.ref] : ''))
  const deadline = useGoals((s) => (t.kind === 'goal' ? s.goalDeadline[t.g.ref] : ''))
  const edits = useGoals((s) => s.edits)
  const ms = useGoals((s) => s.milestones)
  const showDomains = useDomains((d) => d.show)
  if (t.kind === 'outcome') {
    const o = t.o
    const goals = goalsOf(o.code)
    return (
      <Card className="gl-hero">
        <div role="img" aria-label={`${o.title}: ${o.status === 'not-started' ? 'لم يبدأ' : `${o.pace}% من المطلوب حتى اليوم`}`}>
          <Ring value={o.status === 'not-started' ? null : Math.min(100, o.pace)} hue={PACE_HUE[o.status] === 'ink' ? 'foc' : PACE_HUE[o.status]} size={ring}>
            <span className="n">{o.status === 'not-started' ? '–' : `${o.pace}%`}</span><small>من المطلوب</small>
          </Ring>
        </div>
        <div className="gl-hero-t">
          <p className="gl-hero-big">{`${goalsWord(goals.length)} · المحطات ${allMilestones(ms).filter((m) => m.outcome === o.code && m.done).length} من ${allMilestones(ms).filter((m) => m.outcome === o.code).length}`}</p>
          <StatusWord status={o.status} note={o.statusNote} />
          <dl className="gl-facts">
            <div><dt>الموعد</dt><dd>{dayLabel(o.deadline)}</dd></div>
            <div><dt>الأفق</dt><dd>{o.horizon === 'five-years' ? 'خمس سنوات' : o.horizon === 'year' ? 'سنة' : 'الدورة'}</dd></div>
            <div><dt>المعيار</dt><dd>نعم أو لا</dd></div>
          </dl>
          {/* hidden with «إظهار المجالات» off (the owner, 2026-11-16, review m-8); the saved value stays and shows again */}
          {showDomains && <EditValue label="المجال" context={o.title} kind="select" options={DOMAIN_CHOICES} value={domainTitleOf(o.code)} pending={pendingOf(edits).some((e) => e.target === o.code && e.key === 'domain')} disabled={offline} onSave={(v) => goalActions.edit(o.code, o.code, 'domain', v, o.title)} />}
        </div>
      </Card>
    )
  }
  if (t.kind === 'milestone') {
    const m = ms[t.id]
    const pend = pendingOf(edits).filter((e) => e.target === t.id)
    return (
      <Card className="gl-hero">
        <div className="gl-hero-t">
          <p className="gl-hero-big">{m.title}</p>
          {m.criterion && <p className="t-label">{`المعيار: ${m.criterion}`}</p>}
          <dl className="gl-facts">
            <div><dt>الهدف الكبير</dt><dd><a href={hrefOf(`goals/${t.o.code}`)}><OutcomeName code={t.o.code} /></a></dd></div>
            <div><dt>الهدف</dt><dd><a href={hrefOf(`goals/${t.g.ref}`)}>{t.g.title}</a></dd></div>
          </dl>
          <EditValue label="الإنجاز" context={m.title} kind="select" options={['مفتوحة', 'منجزة']} value={m.done ? 'منجزة' : 'مفتوحة'} pending={pend.some((e) => e.key === 'done')} disabled={offline} onSave={(v) => goalActions.edit(t.g.ref, t.id, 'done', v === 'منجزة', m.title)} />
          <EditValue label="الموعد" context={m.title} kind="date" value={m.dueIso} display={dayLabel(m.dueIso)} pending={pend.some((e) => e.key === 'due')} disabled={offline} onSave={(v) => goalActions.edit(t.g.ref, t.id, 'due', v, m.title)} />
          <EditValue label="الدليل" context={m.title} value={m.evidence} pending={pend.some((e) => e.key === 'evidence')} disabled={offline} onSave={(v) => goalActions.edit(t.g.ref, t.id, 'evidence', v, m.title)} />
        </div>
      </Card>
    )
  }
  const g = t.g
  const pct = g.target ? Math.round((g.current / g.target) * 100) : 0
  const pend = pendingOf(edits).filter((e) => e.goal === g.ref && e.target === g.ref)
  return (
    <Card className="gl-hero">
      <div role="img" aria-label={`${g.title}: ${g.measure}، ${pct}%`}>
        <Ring value={pct} hue={PACE_HUE[g.status] === 'ink' ? 'foc' : PACE_HUE[g.status]} size={ring}>
          <span className="n">{`${pct}%`}</span><small>منجز</small>
        </Ring>
      </div>
      <div className="gl-hero-t">
        <p className="gl-hero-big"><span className="n">{g.current}</span>{` من `}<span className="n">{g.target}</span>{` ${g.unit}`}</p>
        <StatusWord status={g.status} note={g.status === 'behind' ? t.o.statusNote : undefined} />
        <EditValue label="الحالة" context={g.title} kind="select" options={GOAL_STATUS_WORDS} value={status} pending={pend.some((e) => e.key === 'status') || pend.some((e) => e.field === 'الحالة')} disabled={offline} onSave={(v) => goalActions.edit(g.ref, g.ref, 'status', v, g.title)} />
        <dl className="gl-facts"><div><dt>الموعد المستهدف</dt><dd>{deadline}</dd></div><div><dt>القياس</dt><dd>{g.measure}</dd></div></dl>
        {pend.some((e) => !e.key) && <p className="t-small gl-pline"><PendingTag compact />{pend.filter((e) => !e.key).map((e) => `${e.field}: ${e.after}`).join(' · ')}</p>}
      </div>
    </Card>
  )
}

/** (features round) «تثبيت في الرئيسية»: a quiet toggle in the header (fixed name, state in aria-pressed,
 *  a check beside the words when on). A pinned goal leads «أهدافي الجارية» on home; five at most. */
function PinToggle({ goal }: { goal: Goal }) {
  const pinned = useLinks((s) => s.pinned).includes(goal.ref)
  const toggle = () => {
    if (!linkActions.pin(goal.ref, !pinned)) actions.toast('خمسة أهداف مثبّتة في الرئيسية؛ يُلغى تثبيت واحد أولاً.')
  }
  return (
    <Button variant="quiet" icon="pin" className="gl-pin" aria-pressed={pinned} onClick={toggle}>
      تثبيت في الرئيسية{pinned && <Icon name="check" size="xs" />}
    </Button>
  )
}

export default function GoalDetail({ params, query, setQuery }: PageProps) {
  const layout = useLayout()
  const page = usePageState()
  const ms = useGoals((s) => s.milestones)
  const edits = useGoals((s) => s.edits)
  const tasks = useTasks((s) => s.tasks)
  const all = allMilestones(ms)
  const t = resolve(params.ref ?? '', new Set(Object.keys(ms)), (id) => ms[id]?.goal)
  const empty = page === 'empty'
  const desk = layout !== 'phone'

  if (!t) {
    return (
      <>
        <PageHeader title="تفاصيل الهدف" back="goals" crumbs={[{ label: 'الأهداف', to: 'goals' }, { label: 'غير موجود' }]} />
        {/* loading: the identifier is not resolved yet; error/offline: the last known answer under the banner */}
        <Card>
          <StateFrame
            skeleton={<div style={{ display: 'grid', gap: 10 }}><Skeleton w={180} h={20} /><Skeleton h={14} /><Skeleton w={120} h={44} shape="pill" /></div>}
            errorText="تعذّر التحقق من هذا المعرّف الآن."
            offlineText="بلا اتصال: لا يمكن التحقق من هذا المعرّف الآن. الخطة المحفوظة على هذا الجهاز في صفحة الأهداف."
            state={empty ? 'normal' : undefined}
          >
            <div className="state-msg"><span className="tile t-late" aria-hidden="true">؟</span><h2>لا هدف بهذا المعرّف</h2><p>{`المعرّف «${params.ref}» ليس هدف كبيراً ولا هدفاً ولا محطة في الخطة.`}</p><Button variant="primary" icon="target" to="goals">الأهداف</Button></div>
          </StateFrame>
        </Card>
      </>
    )
  }

  const goalRef = t.kind === 'outcome' ? goalsOf(t.o.code)[0]?.ref ?? t.o.code : t.g.ref
  const title = t.kind === 'outcome' ? t.o.title : t.kind === 'goal' ? t.g.title : ms[t.id].title
  const kindWord = t.kind === 'outcome' ? 'الهدف الكبير' : t.kind === 'goal' ? 'الهدف' : 'المحطة'
  const myMs = empty ? [] : t.kind === 'outcome' ? all.filter((m) => m.outcome === t.o.code) : t.kind === 'goal' ? all.filter((m) => m.goal === t.g.ref) : []
  const habits = empty ? [] : t.kind === 'outcome' ? habitsOfOutcome(t.o.code) : habitsOfGoal(t.g)
  const myTasks = t.kind === 'goal' ? tasksOfGoal(t.g.ref, tasks) : t.kind === 'outcome' ? goalsOf(t.o.code).flatMap((g) => tasksOfGoal(g.ref, tasks)) : []
  const refs = new Set(t.kind === 'outcome' ? [t.o.code, ...goalsOf(t.o.code).map((g) => g.ref)] : [t.g.ref])
  const myEdits = empty ? [] : edits.filter((e) => (t.kind === 'milestone' ? e.target === t.id : refs.has(e.goal)))
  const titleOf = (e: Edit) => ms[e.target]?.title ?? goalOf(e.goal)?.title ?? outcomeOf(e.goal)?.title ?? ''
  const pace = t.kind === 'outcome' ? { actual: t.o.actual, required: t.o.required } : goalPace(t.g)
  const paceHue = t.kind === 'outcome' ? (t.o.status === 'behind' ? 'late' : 'hab') : t.g.status === 'behind' ? 'late' : 'hab'
  const deadline = t.kind === 'outcome' ? dayLabel(t.o.deadline) : t.g.deadlineLabel
  const newHabit = t.kind === 'goal' ? newHabitHref(goalRef) : `habits/new?source=goal&goal=${goalRef}`

  const meta: ReactNode = t.kind === 'outcome'
    ? <><OutcomeName code={t.o.code} short />{` · ${goalsWord(goalsOf(t.o.code).length)} · الموعد ${deadline}`}</>
    : <><OutcomeName code={t.o.code} />{` · ${t.kind === 'goal' ? `الموعد ${deadline}` : `محطة في «${t.g.title}»`}`}</>
  const acts = (
    <>
      <Button variant="primary" icon="plus" to={newHabit} size={desk ? undefined : 'm'}>{t.kind === 'outcome' ? 'عادة من هذا الهدف الكبير' : 'عادة من هذا الهدف'}</Button>
      <Button variant="tonal" icon="play" to={`focus?goal=${goalRef}`}>بدء تركيز</Button>
      {t.kind === 'goal' && <PinToggle goal={t.g} />}
    </>
  )
  const crumbs = [
    { label: 'الأهداف', to: 'goals' },
    ...(t.kind !== 'outcome' ? [{ label: t.o.title, to: `goals/${t.o.code}` }] : [{ label: 'الشجرة', to: 'goals?view=tree' }]),
    ...(t.kind === 'milestone' ? [{ label: t.g.title, to: `goals/${t.g.ref}` }] : []),
    { label: title },
  ]

  const goalsCard = t.kind === 'outcome' && (
    <Card>
      <CardHeader icon="target" hue="foc" title="الأهداف الفرعية" sub={goalsWord(goalsOf(t.o.code).length)} level={2} />
      <div className="gl-goal-rows">
        {(empty ? [] : goalsOf(t.o.code)).map((g) => (
          <a key={g.ref} className="list-row" href={hrefOf(`goals/${g.ref}`)}>
            <span className="grow"><b>{g.title}</b><span className="t-small" style={{ display: 'block' }}>{g.measure}</span></span>
            <StatusWord status={g.status} />
          </a>
        ))}
        {empty && <p className="t-label">لا أهداف لهذا الهدف الكبير بعد.</p>}
      </div>
    </Card>
  )
  const indicator = t.kind !== 'milestone' && (
    <IndicatorCard refId={t.kind === 'outcome' ? t.o.code : t.g.ref} title={title} ms={myMs} habits={habits} tasks={myTasks} spark={t.o.spark} />
  )
  const paceCard = t.kind !== 'milestone' && <PaceCard actual={empty ? [] : pace.actual} required={empty ? [] : pace.required} hue={paceHue} what={title} deadline={deadline} />
  const msCard = t.kind !== 'milestone' && <MilestonesCard list={myMs} linkGoal={t.kind === 'outcome'} title={t.kind === 'outcome' ? 'محطات الهدف الكبير' : 'المحطات'} />
  const stepper = t.kind !== 'milestone' && <MilestoneStepper list={myMs} title={title} />
  const contrib = t.kind !== 'milestone' && <ContributionsCard ms={myMs} habits={habits} tasks={myTasks} title={title} />
  const underCard = t.kind !== 'milestone' && (
    <UnderGoalCard
      scope={t.kind === 'goal' ? { kind: 'goal', goal: t.g } : { kind: 'outcome', code: t.o.code }}
      milestones={myMs}
      filter={query.filter}
      edit={query.edit === '1'}
      add={query.add}
      setQuery={setQuery}
    />
  )
  const log = <EditLogCard list={myEdits} titleOf={titleOf} />

  return (
    <>
      <PageHeader title={title} meta={meta} back={t.kind === 'milestone' ? `goals/${t.g.ref}` : t.kind === 'goal' ? `goals/${t.o.code}` : 'goals'} crumbs={crumbs} actions={layout === 'tablet' ? undefined : acts} />
      {layout === 'tablet' && <div className="gl-acts">{acts}</div>}
      <p className="sr">{`صفحة ${kindWord}`}</p>
      <StateFrame
        skeleton={<DetailSkeleton desk={desk} />}
        errorText="تعذّر تحديث هذا الهدف الآن. هذه آخر نسخة محفوظة."
        offlineText="التعديل يحتاج اتصالاً. تأشير المهام والعادات يُحفظ على هذا الجهاز."
        staleText="آخر تحديث: اليوم 12:58"
      >
        {layout === 'desk' ? (
          <div className="gl-dgrid">
            <div className="gl-dcol">
              <HeroCard t={t} />
              {stepper}
              {msCard}
              {goalsCard}
              {underCard}
            </div>
            <div className="gl-dcol">
              {paceCard}
              {contrib}
              {indicator}
              {log}
            </div>
          </div>
        ) : layout === 'tablet' ? (
          <div className="gl-dcol">
            <HeroCard t={t} />
            {paceCard}
            {stepper}
            {contrib}
            {msCard}
            {goalsCard}
            {underCard}
            {indicator}
            {log}
          </div>
        ) : (
          <div className="gl-dcol">
            <HeroCard t={t} />
            {paceCard}
            {stepper}
            {contrib}
            {msCard}
            {goalsCard}
            {underCard}
            {indicator}
            {log}
          </div>
        )}
      </StateFrame>
    </>
  )
}

