/* «الأهداف» · الطبقة المستلهمة (W23): هرم الخطة، ولوحة الرؤية، وحلقة الهدف مع ما تحته، وسلّم المحطات،
   وإسهام العادات والمهام. كلها تقرأ من المصدر نفسه (model.ts، data/links.ts، data/tasks.ts)، ولا تضيف
   بياناً جديداً إلا نص لوحة الرؤية (mock-extra.ts). لا لون إلا بمتغيّر، والتواريخ ميلادية.
   - GoalHierarchy: الرؤية، ثم الأهداف الكبرى، ثم المحطات، ثم العادات والمهام، بعدّها ورابطها (نمط تسلسل الهدف، Griply).
   - VisionBoard: بلاطات زجاجية بكلمات صاحبها (لوحة الرؤية، Griply).
   - MiniRing + OutcomeLinks: حلقة تقدّم صغيرة وعدد العادات والمهام تحت الهدف (بطاقة الهدف، Griply).
   - MilestoneStepper: «منجزة · الحالية · التالية» بتواريخها (سلّم المحطات).
   - ContributionsCard: أشرطة صغيرة لما يغذّي الهدف: المحطات والعادات والمهام. */
import type { CSSProperties } from 'react'
import { OUTCOMES, TODAY, type Habit, type Hue, type Task } from '@/data/mock'
import { useLinkedData } from '@/data/links'
import { tasksOfGoal } from '@/data/tasks'
import { hrefOf } from '@/router/router'
import { Badge, Card, Code, CardHeader, Icon, Tile, countWord, cx, hueClass } from '@/ui'
import { VISION_TILES } from './mock-extra'
import {
  allMilestones, dayLabel, goalsOf, habitsOfGoal, habitsOfOutcome, isLate, outcomeOf, relative, underWord, useGoals, type MilestoneRow,
} from './model'
import './hierarchy.css'

/* ---------- a small progress ring (the goal card, the stepper's head) ---------- */
export function MiniRing({ value, hue, size = 52, label, unit = '%' }: { value: number | null; hue: Hue; size?: number; label: string; unit?: string }) {
  const v = value == null ? 0 : Math.max(0, Math.min(100, value))
  return (
    <span className={cx('gl-mring', hueClass(hue))} style={{ width: size, height: size } as CSSProperties} role="img" aria-label={label}>
      <svg viewBox="0 0 44 44" aria-hidden="true">
        <circle className="trk" cx="22" cy="22" r="18" />
        {v > 0 && <circle className="val" cx="22" cy="22" r="18" pathLength={100} style={{ strokeDasharray: `${v} 100` }} />}
      </svg>
      <span className="n" aria-hidden="true">{value == null ? '–' : `${Math.round(v)}${unit}`}</span>
    </span>
  )
}

/* ---------- what is linked under one big goal ---------- */
export interface OutcomeLinkCounts { habits: Habit[]; tasks: Task[]; openTasks: number; doneMs: number; totalMs: number }
/** The habits and tasks under a big goal (live), and its milestones' count. */
export function useOutcomeLinks(code: string): OutcomeLinkCounts {
  const { tasks } = useLinkedData()
  const ms = useGoals((s) => s.milestones)
  const mine = allMilestones(ms).filter((m) => m.outcome === code)
  const t = goalsOf(code).flatMap((g) => tasksOfGoal(g.ref, tasks))
  return { habits: habitsOfOutcome(code), tasks: t, openTasks: t.filter((x) => !x.done).length, doneMs: mine.filter((m) => m.done).length, totalMs: mine.length }
}

/** The strip between a goal card's figures and its unfolding list: a ring of the milestones done, and
 *  the words «عادتان · 4 مهام» (what is under it). */
export function OutcomeLinks({ code, title }: { code: string; title: string }) {
  const { habits, tasks, doneMs, totalMs } = useOutcomeLinks(code)
  const pct = totalMs ? Math.round((doneMs / totalMs) * 100) : null
  return (
    <div className="gl-olinks">
      <MiniRing value={pct} hue={pct != null && pct >= 100 ? 'hab' : 'foc'} label={pct == null ? `${title}: لا محطات بعد` : `${title}: ${doneMs} من ${totalMs} محطات منجزة`} />
      <span className="gl-olinks-t">
        <b>{totalMs ? `المحطات ${doneMs} من ${totalMs}` : 'لا محطات بعد'}</b>
        <small><Icon name="link" size="xs" />{underWord(habits.length, tasks.length)}</small>
      </span>
    </div>
  )
}

/* ---------- the pyramid: vision → big goals → milestones → habits and tasks ---------- */
export function GoalHierarchy() {
  const { tasks } = useLinkedData()
  const ms = useGoals((s) => s.milestones)
  const all = allMilestones(ms)
  const done = all.filter((m) => m.done).length
  const habitsN = OUTCOMES.reduce((a, o) => a + habitsOfOutcome(o.code).length, 0)
  const tasksN = tasks.filter((t) => t.goalRef).length
  const steps: { n: number; icon: 'eye' | 'target' | 'flag' | 'tasks'; hue: Hue; title: string; big: string; line: string; to: string }[] = [
    { n: 1, icon: 'eye', hue: 'foc', title: 'الرؤية', big: 'صورة خمس سنوات', line: 'بكلماتي، في لوحة الرؤية وفي رسالتي', to: 'mission' },
    { n: 2, icon: 'target', hue: 'hab', title: 'الأهداف الكبرى', big: String(OUTCOMES.length), line: 'كل هدف بمعيار نعم أو لا', to: 'goals?view=tree' },
    { n: 3, icon: 'flag', hue: 'moo', title: 'المحطات', big: `${done} من ${all.length}`, line: 'منجزة بموعدها ودليلها', to: 'goals?view=table&table=milestones' },
    { n: 4, icon: 'tasks', hue: 'bre', title: 'العادات والمهام', big: `${habitsN} · ${tasksN}`, line: `${countWord(habitsN, 'عادة')} و${countWord(tasksN, 'مهمة')} تخدم الأهداف`, to: 'goals?view=table&table=goals' },
  ]
  return (
    <Card as="section" className="gl-hier" aria-labelledby="gl-hier-h">
      <CardHeader id="gl-hier-h" icon="tree" hue="foc" title="من الرؤية إلى الخطوة" sub="كل مستوى يخدم الذي فوقه" level={2} />
      <ol className="gl-hier-steps">
        {steps.map((s, i) => (
          <li key={s.n} className={cx('gl-hier-step', hueClass(s.hue))}>
            <a href={hrefOf(s.to)} className="gl-hier-a">
              <span className="gl-hier-top"><Tile icon={s.icon} hue={s.hue} /><span className="gl-hier-n" aria-hidden="true">{s.n}</span></span>
              <b className="gl-hier-t">{s.title}</b>
              <span className="gl-hier-big n">{s.big}</span>
              <small>{s.line}</small>
            </a>
            {i < steps.length - 1 && <Icon name="chev" size="s" className="gl-hier-arr" aria-hidden="true" />}
          </li>
        ))}
      </ol>
    </Card>
  )
}

/* ---------- the vision board ---------- */
export function VisionBoard() {
  return (
    <section className="gl-vision" aria-labelledby="gl-vision-h">
      <div className="gl-vhead">
        <Tile icon="eye" hue="foc" />
        <div className="grow">
          <h2 id="gl-vision-h">لوحة الرؤية</h2>
          <span className="t-small">ما أريده بكلماتي، وكل بلاطة تفتح الهدف الذي يخدمها</span>
        </div>
        <a className="btn quiet" href={hrefOf('mission')}>رسالتي ورؤيتي</a>
      </div>
      <ul className="gl-vgrid">
        {VISION_TILES.map((t) => {
          const o = outcomeOf(t.outcome)
          return (
            <li key={t.id}>
              <Card to={`goals/${t.outcome}`} hue={t.hue} className="gl-vtile" aria-label={`${t.words} ${o ? `الهدف: ${o.title}` : ''}`}>
                <span className="gl-vtile-top"><Tile icon={t.icon} hue={t.hue} /><span className="gl-vwhen">{t.when}</span></span>
                <span className="gl-vwords">{t.words}</span>
                {o && <span className="gl-vfoot"><Code>{o.code}</Code></span>}
              </Card>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ---------- the stepper: done · current · next ---------- */
type StepState = 'done' | 'current' | 'next'
const STEP_WORD: Record<StepState, string> = { done: 'منجزة', current: 'الحالية', next: 'التالية' }
const SHOW_DONE = 2
const SHOW_NEXT = 3

export function MilestoneStepper({ list, title }: { list: MilestoneRow[]; title: string }) {
  const sorted = [...list].sort((a, b) => a.dueIso.localeCompare(b.dueIso))
  const curIdx = sorted.findIndex((m) => !m.done)
  const state = (i: number): StepState => (sorted[i].done ? 'done' : i === curIdx ? 'current' : 'next')
  // a window around the current step: the last two done, the current, the next three (the card below lists them all)
  const from = curIdx === -1 ? Math.max(0, sorted.length - SHOW_DONE - 1) : Math.max(0, curIdx - SHOW_DONE)
  const to = curIdx === -1 ? sorted.length : Math.min(sorted.length, curIdx + 1 + SHOW_NEXT)
  const shown = sorted.slice(from, to)
  const before = from
  const after = sorted.length - to
  const doneN = sorted.filter((m) => m.done).length
  return (
    <Card as="section" aria-labelledby="gl-step-h" className="gl-stepcard">
      <CardHeader
        id="gl-step-h"
        icon="flag"
        hue="moo"
        title="طريق المحطات"
        sub={sorted.length ? `${doneN} من ${sorted.length} منجزة · ${title}` : title}
        level={2}
      />
      {sorted.length === 0 ? <p className="t-label">لا محطات بعد. تظهر هنا حين تُكتب في الخطة.</p> : (
        <ol className="gl-step" aria-label="خطوات الطريق بترتيب مواعيدها">
          {before > 0 && <li className="gl-step-more"><span>{`قبلها ${countWord(before, 'محطة')} منجزة`}</span></li>}
          {shown.map((m) => {
            const i = sorted.indexOf(m)
            const st = state(i)
            const late = isLate(m)
            return (
              <li key={m.id} className={cx('gl-step-i', `is-${st}`, late && 'late')} aria-current={st === 'current' ? 'step' : undefined}>
                <span className="gl-step-mk" aria-hidden="true">{st === 'done' ? <Icon name="check" size="xs" /> : st === 'current' ? <span className="gl-step-pulse" /> : null}</span>
                <span className="gl-step-b">
                  <a className="gl-step-t" href={hrefOf(`goals/${m.goal}`)}>{m.title}</a>
                  <span className="gl-step-s">
                    <span className="gl-step-state">{STEP_WORD[st]}</span>
                    <span className="n">{dayLabel(m.dueIso)}</span>
                    {late ? <Badge tone="late">{relative(m.dueIso)}</Badge> : st !== 'done' && <span>{relative(m.dueIso)}</span>}
                  </span>
                </span>
              </li>
            )
          })}
          {after > 0 && <li className="gl-step-more"><span>{`وبعدها ${countWord(after, 'محطة')}`}</span></li>}
        </ol>
      )}
    </Card>
  )
}

/* ---------- what feeds the goal: milestones, each habit, the tasks (small bars) ---------- */
function Bar({ pct, label, value }: { pct: number; label: string; value: string }) {
  return (
    <span className="gl-bar" role="img" aria-label={`${label}: ${value}`}>
      <i style={{ inlineSize: `${Math.max(0, Math.min(100, pct))}%` }} />
    </span>
  )
}

export function ContributionsCard({ ms, habits, tasks, title }: { ms: MilestoneRow[]; habits: Habit[]; tasks: Task[]; title: string }) {
  const msDone = ms.filter((m) => m.done).length
  const tDone = tasks.filter((t) => t.done).length
  const rows: { key: string; icon: 'flag' | 'tasks' | Habit['icon']; hue: Hue; label: string; value: string; pct: number; to?: string }[] = [
    ...(ms.length ? [{ key: 'ms', icon: 'flag' as const, hue: 'moo' as Hue, label: 'المحطات', value: `${msDone} من ${ms.length}`, pct: Math.round((msDone / ms.length) * 100) }] : []),
    ...habits.map((h) => ({ key: h.code, icon: h.icon, hue: h.hue, label: h.title, value: `القوة ${h.strength}%`, pct: h.strength, to: `habits/${h.code}` })),
    ...(tasks.length ? [{ key: 'tasks', icon: 'tasks' as const, hue: 'bre' as Hue, label: 'المهام', value: `${tDone} من ${tasks.length}`, pct: Math.round((tDone / tasks.length) * 100) }] : []),
  ]
  return (
    <Card as="section" aria-labelledby="gl-contrib-h">
      <CardHeader id="gl-contrib-h" icon="link" hue="hab" title="ما يغذّي هذا الهدف" sub={`${title} · ${underWord(habits.length, tasks.length)}`} level={2} />
      {rows.length === 0 ? <p className="t-label">لا عادات ولا مهام ولا محطات مرتبطة بعد. الربط من «تحت هذا الهدف».</p> : (
        <ul className="gl-contrib">
          {rows.map((r) => {
            const body = (
              <>
                <span className={cx('gl-hi', hueClass(r.hue))} aria-hidden="true"><Icon name={r.icon} size="xs" /></span>
                <span className="gl-contrib-l">{r.label}</span>
                <Bar pct={r.pct} label={r.label} value={r.value} />
                <span className="gl-contrib-v n">{r.value}</span>
              </>
            )
            return <li key={r.key} className={hueClass(r.hue)}>{r.to ? <a className="gl-contrib-r" href={hrefOf(r.to)}>{body}</a> : <div className="gl-contrib-r">{body}</div>}</li>
          })}
        </ul>
      )}
    </Card>
  )
}

/** Today's date for the stepper's neighbours (kept here so the page imports one place). */
export const TODAY_ISO = TODAY.iso
export { habitsOfGoal }
