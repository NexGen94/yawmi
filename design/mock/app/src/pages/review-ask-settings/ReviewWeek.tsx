/* المراجعة · الأسبوع (web WeeklyReview + WeeklyInsight). Fixes ع15: the week opens with a sentence
   that judges it and «توليد مراجعة الأسبوع» as the first thing (02-ia §2.2, §4), then the four
   numbers each with its unit and sentence. The pace of the cycle is drawn as direction C's two
   lines (actual against required) in this language, with every domain's path in a word.
   Generating asks for the consent first (a dialog here, nothing loads before it). */
import { useState } from 'react'
import { CYCLE_PACE, OUTCOMES, REVIEW_WEEK, WEEK_COMPLETION, WEEK_DAYS } from '@/data/mock'
import { useDomainGroups, useDomains } from '@/data/domains'
import { useLayout } from '@/mock/layout'
import { useMock } from '@/mock/state'
import { actions, getStore } from '@/data/store'
import {
  AiLine, Badge, Button, Card, Code, CardHeader, Disclosure, Icon, PaceLines, Skeleton, StatNumber, StateFrame, Stats, WeekStrip, Why, countWord, cx,
} from '@/ui'
import { ConsentDialog, InsightBlock, Thinking } from './ai'
import { Ritual } from './Ritual'
import { WeekObjectives } from './WeekObjectives'
import { CYCLE_LINES, PREVIOUS_REVIEWS, REVIEW_INSIGHT, REVIEW_JOURNAL, REVIEW_LISTS } from './mock-extra'
import { THINK_MS, ras, setRas, useRas } from './ras-store'

let timer = 0
function generate(pageState: string) {
  window.clearTimeout(timer)
  setRas({ review: 'loading' })
  timer = window.setTimeout(() => {
    setRas({ review: pageState === 'error' ? 'idle' : 'ok' })
    if (pageState === 'error') actions.toast('تعذّر التحليل الآن. تُعاد المحاولة من الزر نفسه.', { tone: 'warn' })
  }, THINK_MS)
}

/* ---------- the hero: the verdict, then the AI paragraph and its one button ---------- */
function WeekInsight() {
  const { pageState } = useMock()
  const phase = useRas((s) => s.review)
  const lines = useRas((s) => s.lines)
  const [asking, setAsking] = useState(false)
  const showDomains = useDomains((d) => d.show)
  const offline = pageState === 'offline'
  const start = () => {
    if (!getStore().aiConsent) { setAsking(true); return }
    generate(pageState)
  }
  return (
    <Card className="rv-hero t-foc" aria-labelledby="rv-verdict">
      <div className="rv-hero-top">
        <span className="tile t-foc"><Icon name="cal" /></span>
        <p className="rv-kick">{`مراجعة الأسبوع · ${REVIEW_WEEK.range}`}</p>
      </div>
      <h2 id="rv-verdict" className="rv-verdict">{showDomains ? REVIEW_WEEK.verdict : REVIEW_WEEK.verdictPlain}</h2>
      <div className="rv-insight" aria-busy={phase === 'loading'}>
        {phase === 'loading' && <Thinking />}
        {phase === 'ok' && (
          <InsightBlock lines={showDomains ? REVIEW_INSIGHT.lines : REVIEW_INSIGHT.linesPlain} maxLines={lines} days={REVIEW_INSIGHT.days} sources={REVIEW_INSIGHT.sources} question={REVIEW_INSIGHT.question} deeper={REVIEW_INSIGHT.deeper} />
        )}
        {phase !== 'ok' && phase !== 'loading' && (
          <p className="t-label">لم تُولَّد مراجعة لهذا الأسبوع بعد. فقرة من سطرين بمصادرها وأيامها، تقدير من أرقام الأسبوع وكلماته.</p>
        )}
      </div>
      <div className="rv-hero-act">
        {phase === 'ok' ? (
          <Button variant="tonal" icon="refresh" disabled={offline} onClick={start}>إعادة التوليد</Button>
        ) : (
          <Button variant="primary" icon="sparkle" loading={phase === 'loading'} disabled={offline || phase === 'loading'} onClick={start}>توليد مراجعة الأسبوع</Button>
        )}
        {offline && <Why>التوليد يحتاج اتصالاً. الأرقام أدناه من هذا الجهاز.</Why>}
      </div>
      <ConsentDialog open={asking} onOpenChange={setAsking} onConsent={(p) => { ras.grant(p); generate(pageState) }} />
    </Card>
  )
}

/* ---------- the four numbers, and the seven days ---------- */
function WeekNumbers({ cols }: { cols: number }) {
  const strip = WEEK_DAYS.map((d, i) => ({ ...d, pct: WEEK_COMPLETION[i], today: i === WEEK_DAYS.length - 1 }))
  return (
    <Card aria-labelledby="rv-num-h">
      <CardHeader id="rv-num-h" title="أرقام الأسبوع" sub="كل رقم بوحدته، ومن أين جاء" level={2} />
      <Stats cols={cols}>
        {REVIEW_WEEK.numbers.map((n) => (
          <div key={n.label} className="rv-stat">
            <StatNumber value={n.value} unit={n.unit === '%' ? '%' : ` ${n.unit}`} decimals={Number.isInteger(n.value) ? 0 : 1} label={n.label} hue={n.hue} />
            <span className="rv-stat-n">{n.note}</span>
          </div>
        ))}
      </Stats>
      <div className="rv-sep" />
      <WeekStrip days={strip} />
      <p className="rv-foot">
        <span>{`يومية الصباح: ${REVIEW_JOURNAL.morning} من ${REVIEW_JOURNAL.days}`}</span>
        <span>{`يومية المساء: ${REVIEW_JOURNAL.evening} من ${REVIEW_JOURNAL.days}`}</span>
        <span>{`أيام العادات اليومية: ${REVIEW_JOURNAL.habitDays} من ${REVIEW_JOURNAL.days}`}</span>
      </p>
    </Card>
  )
}

/* ---------- where am I: the two pace lines and every domain in a word ---------- */
/* (2026-11-16) The domains are live (data/domains.ts): «بلا مجال» last when an outcome has none. With
   «إظهار المجالات» off, all twelve outcomes in rows instead: the late ones, the rest that started, and the
   ones not started yet (review M-2: the same 12 as the tree and home). A domain with no outcome says so,
   and one whose outcomes have not started says «لم يبدأ» (review m-1), never «على المسار». */
function PaceCard() {
  const ahead = CYCLE_PACE.pace >= CYCLE_PACE.required
  const show = useDomains((s) => s.show)
  const groups = useDomainGroups()
  const started = OUTCOMES.filter((o) => o.status !== 'not-started')
  const late = started.filter((o) => o.status === 'behind')
  const onTrack = started.filter((o) => o.status !== 'behind')
  const notStarted = OUTCOMES.filter((o) => o.status === 'not-started')
  const codes = (list: typeof OUTCOMES) => list.map((b, i) => <span key={b.code}>{i > 0 && '، '}<Code>{b.code}</Code></span>)
  return (
    <Card aria-labelledby="rv-pace-h" hue={ahead ? 'hab' : 'late'}>
      <CardHeader id="rv-pace-h" icon="target" hue="hab" title="وتيرة الدورة" sub="الفعلي مقابل المطلوب حتى اليوم · تراكمي" level={2} />
      <div className="pace-verdict"><span className="n">{CYCLE_PACE.pace}%</span><span className="t-label">مقابل <span className="ltr">{`${CYCLE_PACE.required}%`}</span>{` مطلوبة · ${ahead ? 'متقدّمة قليلاً' : 'خلف الوتيرة'}`}</span></div>
      <PaceLines actual={CYCLE_LINES.actual} required={CYCLE_LINES.required} labels={CYCLE_LINES.labels} height={150}
        spoken={`وتيرة الدورة: الفعلي ${CYCLE_LINES.actual.at(-1)} بالمئة مقابل ${CYCLE_LINES.required.at(-1)} مطلوبة حتى اليوم، على مدى ${CYCLE_LINES.actual.length} أسابيع`} />
      {!show ? (
        <ul className="rv-domains" aria-label="مسار الأهداف الكبيرة">
          {late.length > 0 && (
            <li className="t-late">
              <span className="tile"><Icon name="alert" /></span>
              <span className="grow">{countWord(late.length, 'هدف كبير')}</span>
              <Badge tone="late"><span className="nw">خلف الوتيرة · {codes(late)}</span></Badge>
            </li>
          )}
          <li className="t-hab">
            <span className="tile"><Icon name="check" /></span>
            <span className="grow">{countWord(onTrack.length, 'هدف كبير')}</span>
            <Badge hue="hab" tone="hue">على المسار</Badge>
          </li>
          {notStarted.length > 0 && (
            <li className="t-ink">
              <span className="tile"><Icon name="clock" /></span>
              <span className="grow">{countWord(notStarted.length, 'هدف كبير')}</span>
              <Badge><span className="nw">لم يبدأ · {codes(notStarted)}</span></Badge>
            </li>
          )}
        </ul>
      ) : (
      <ul className="rv-domains" aria-label="مسار كل مجال">
        {groups.map((d) => {
          const os = d.outcomes.filter((o) => o.status !== 'not-started')
          const behind = os.filter((o) => o.status === 'behind')
          return (
            <li key={d.key} className={cx(`t-${d.hue}`)}>
              <span className="tile"><Icon name={d.icon} /></span>
              <span className="grow">{d.title}</span>
              {d.outcomes.length === 0 ? <span className="t-small">لا أهداف كبيرة</span>
                : behind.length ? <Badge tone="late"><span className="nw">خلف الوتيرة · {behind.map((b, i) => <span key={b.code}>{i > 0 && '، '}<Code>{b.code}</Code></span>)}</span></Badge>
                : os.length === 0 ? <Badge>لم يبدأ</Badge>
                : <Badge hue="hab" tone="hue">على المسار</Badge>}
            </li>
          )
        })}
      </ul>
      )}
    </Card>
  )
}

function Lists() {
  const groups: { title: string; icon: 'check' | 'alert' | 'flag'; hue: 'hab' | 'late' | 'foc'; items: string[] }[] = [
    { title: 'تمّ', icon: 'check', hue: 'hab', items: REVIEW_LISTS.done },
    { title: 'معطَّل', icon: 'alert', hue: 'late', items: REVIEW_LISTS.blocked },
    { title: 'التالي', icon: 'flag', hue: 'foc', items: REVIEW_LISTS.next },
  ]
  return (
    <Card aria-label="تمّ ومعطّل والتالي">
      <div className="rv-lists">
        {groups.map((g) => (
          <section key={g.title} className={`t-${g.hue}`} aria-labelledby={`rv-l-${g.icon}`}>
            <h3 id={`rv-l-${g.icon}`} className="rv-lh"><span className="tile"><Icon name={g.icon} /></span>{g.title}<span className="t-small n">{g.items.length}</span></h3>
            <ul>{g.items.map((it) => <li key={it}>{it}</li>)}</ul>
          </section>
        ))}
      </div>
    </Card>
  )
}

function Previous() {
  const lines = useRas((s) => s.lines)
  return (
    <Card aria-labelledby="rv-prev-h">
      <CardHeader id="rv-prev-h" title="المراجعات السابقة" sub="تُحفظ كل مراجعة بعد توليدها" level={2} />
      <div className="rv-prev">
        {PREVIOUS_REVIEWS.map((r) => (
          <Disclosure key={r.week} summary={r.week} note="تقدير">
            <div className="as-lines">{r.lines.slice(0, lines).map((l, i) => <AiLine key={l} id={`prev-${r.week}-${i}`} text={l} plain={l} from={`أيام تلك المراجعة: ${r.days.join('، ')}.`} />)}</div>
            <p className="as-days"><Icon name="cal" size="xs" />من أيام: {r.days.join('، ')}</p>
          </Disclosure>
        ))}
      </div>
    </Card>
  )
}

function WeekSkeleton({ desk }: { desk: boolean }) {
  const main = (
    <div className="rv-col">
      <Skeleton card h={230} shape="card" />
      <Skeleton card h={250} shape="card" />
    </div>
  )
  return desk ? <div className="rv-grid">{main}<div className="rv-col"><Skeleton card h={330} shape="card" /><Skeleton card h={200} shape="card" /></div></div> : main
}

export default function ReviewWeek() {
  const layout = useLayout()
  const desk = layout !== 'phone'
  const empty = {
    icon: 'cal' as const,
    title: 'لا عادات ولا يوميات هذا الأسبوع بعد',
    text: 'تظهر هنا أرقام الأسبوع وجملته، ومراجعة الذكاء حين تُولَّد.',
    action: <Button variant="primary" icon="plus" to="habits/new">عادة جديدة</Button>,
  }
  const offlineText = 'الأرقام من هذا الجهاز. توليد المراجعة يعود مع الاتصال.'
  if (layout === 'desk') {
    return (
      <StateFrame skeleton={<WeekSkeleton desk />} empty={empty} errorText="تعذّر تحديث الأسبوع الآن. هذه آخر نسخة محفوظة." offlineText={offlineText}>
        <div className="rv-grid">
          <div className="rv-col"><WeekInsight /><Ritual /><WeekObjectives /><WeekNumbers cols={4} /><Lists /></div>
          <div className="rv-col"><PaceCard /><Previous /></div>
        </div>
      </StateFrame>
    )
  }
  return (
    <StateFrame skeleton={<WeekSkeleton desk={false} />} empty={empty} errorText="تعذّر تحديث الأسبوع الآن. هذه آخر نسخة محفوظة." offlineText={offlineText}>
      <div className="rv-col">
        <WeekInsight />
        <Ritual />
        <WeekObjectives />
        <WeekNumbers cols={desk ? 4 : 2} />
        {desk ? <div className="rv-two"><PaceCard /><Lists /></div> : <><PaceCard /><Lists /></>}
        <Previous />
      </div>
    </StateFrame>
  )
}
