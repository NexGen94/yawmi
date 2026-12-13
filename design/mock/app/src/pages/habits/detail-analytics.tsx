/* «تحليلات»: three figures added to «الأنماط» (glass sample; the analytics of habit trackers, in «يومي»'s
   words). Everything is read from the ONE live log (src/data/habits.ts), never kept as a copy:
   - the longest streak, beside the current one (a weekly habit counts weeks; an abstain habit, clean days),
   - this month against the last (a daily habit: the completion rate; a weekly or abstain habit: the days
     done, because a rate of days does not describe it). The running month is not over, and the words say so,
   - the weekday distribution: how many days were done on each weekday, over the whole log.
   The weekday RATES stay in «الأنماط» above; this chart is the other measure (counts), so a weekday with
   few scheduled days is not mistaken for a strong one. No verdicts: a lower month reads «أقل … والشهر جارٍ». */
import { MONTHS, WEEKDAYS, countWord } from '@/ui/words'
import type { Habit, HabitToday } from '@/data/mock'
import {
  TODAY_ORD, bestStreakOf, habitLog, isoOfOrd, ordOf, streakOf, todayEntry, windowCounts, type HabitsState,
} from '@/data/habits'
import { cx } from '@/ui'

const WD_SHORT = WEEKDAYS.map((w) => w.replace(/^ال/, ''))
const pad = (n: number) => String(n).padStart(2, '0')

interface MonthFigure { done: number; due: number; pct: number | null }
/** One calendar month from the log; today counts once it is logged (as rateOf does). */
function monthFigure(h: Habit, s: HabitsState, t: HabitToday | undefined, year: number, month: number): MonthFigure {
  const first = ordOf(`${year}-${pad(month)}-01`)
  const last = (month === 12 ? ordOf(`${year + 1}-01-01`) : ordOf(`${year}-${pad(month + 1)}-01`)) - 1
  const w = windowCounts(h, first, last, s)
  let { done, due } = w
  if (TODAY_ORD >= first && TODAY_ORD <= last) {
    const te = todayEntry(h.code, t, s)
    if (te && te.state !== 'skipped' && te.state !== 'vacation' && te.state !== 'partial' && te.state !== 'missed') { due++; if (te.state === 'done') done++ }
  }
  return { done, due, pct: due ? Math.round((done / due) * 100) : null }
}

/** The days done on each weekday (index 0 = Sunday), over the log and today. */
function doneByWeekday(h: Habit, s: HabitsState, t: HabitToday | undefined): number[] {
  const out = Array(7).fill(0) as number[]
  const day = (iso: string) => new Date(ordOf(iso) * 86_400_000).getUTCDay()
  for (const e of habitLog(h.code, s)) if (e.state === 'done') out[day(e.iso)]++
  const te = todayEntry(h.code, t, s)
  if (te?.state === 'done') out[day(isoOfOrd(TODAY_ORD))]++
  return out
}

/** «6 نقاط» · «نقطة واحدة» · «نقطتان» */
const points = (n: number) => (n === 1 ? 'نقطة واحدة' : n === 2 ? 'نقطتان' : n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`)

export function AnalyticsBlock({ h, t, s }: { h: Habit; t: HabitToday | undefined; s: HabitsState }) {
  const abstain = h.kind === 'abstain'
  const weekly = h.period !== 'day'
  const unit = weekly ? 'أسبوع' : 'يوم'

  // 1. the streaks (the same rule everywhere: today counts once it is done)
  const cur = streakOf(h, s, t)
  const best = Math.max(cur, bestStreakOf(h, s, t))
  const bestLabel = abstain ? 'أطول فترة نظيفة' : 'أطول سلسلة'

  // 2. this month against the last
  const nowY = 2026
  const nowM = +isoOfOrd(TODAY_ORD).slice(5, 7)
  const prevM = nowM === 1 ? 12 : nowM - 1
  const cm = monthFigure(h, s, t, nowY, nowM)
  const pm = monthFigure(h, s, t, nowM === 1 ? nowY - 1 : nowY, prevM)
  const asRate = !abstain && !weekly
  const curV = asRate ? cm.pct : cm.due ? cm.done : null
  const prevV = asRate ? pm.pct : pm.due ? pm.done : null
  const scaleTop = Math.max(asRate ? 100 : 1, curV ?? 0, prevV ?? 0)
  const fmt = (v: number | null) => (v == null ? '—' : asRate ? `${v}%` : String(v))
  const measure = asRate ? 'نسبة الإنجاز' : abstain ? 'الأيام النظيفة' : 'الأيام المنجزة'
  let compare: string
  if (curV == null) compare = 'لا أيام في هذا الشهر بعد.'
  else if (prevV == null) compare = 'لا بيانات للشهر الماضي للمقارنة.'
  else if (curV === prevV) compare = 'مثل الشهر الماضي.'
  else if (asRate) compare = curV > prevV ? `أعلى بـ${points(curV - prevV)} من الشهر الماضي.` : `أقل بـ${points(prevV - curV)} من الشهر الماضي، والشهر لم ينتهِ بعد.`
  else compare = curV > prevV ? `أكثر من الشهر الماضي بـ${countWord(curV - prevV, 'يوم', 'acc')}.` : `أقل من الشهر الماضي بـ${countWord(prevV - curV, 'يوم', 'acc')}، والشهر لم ينتهِ بعد.`
  const monthWord = `${MONTHS[nowM - 1]} حتى اليوم`
  const prevWord = MONTHS[prevM - 1]

  // 3. the weekday distribution
  const wd = doneByWeekday(h, s, t)
  const total = wd.reduce((a, b) => a + b, 0)
  const top = Math.max(...wd)
  const bestIdx = top > 0 ? wd.indexOf(top) : -1
  const spoken = `عدد الأيام المنجزة في كل يوم من الأسبوع، من الأحد: ${wd.map((n, i) => `${WEEKDAYS[i]}: ${n}`).join('، ')}.`

  return (
    <section className="hb-an" aria-labelledby={`hb-an-h-${h.code}`}>
      <h3 id={`hb-an-h-${h.code}`} className="hb-sub">تحليلات</h3>

      <div className="hb-an-streak">
        <div>
          <p className="hb-an-n n">{best > 0 ? countWord(best, unit) : '—'}</p>
          <p className="t-small">{bestLabel}</p>
        </div>
        <div>
          <p className="hb-an-n n">{cur > 0 ? countWord(cur, unit) : '—'}</p>
          <p className="t-small">{abstain ? 'الفترة الحالية' : 'السلسلة الحالية'}</p>
        </div>
      </div>

      <div className="hb-an-month" role="group" aria-label={`${measure}: ${monthWord} مقابل ${prevWord}`}>
        {[{ w: monthWord, v: curV, cls: 'now' }, { w: prevWord, v: prevV, cls: 'prev' }].map((r) => (
          <div key={r.cls} className={cx('hb-an-row', r.cls)}>
            <span className="hb-an-w">{r.w}</span>
            <span className="hb-an-bar" aria-hidden="true"><i style={{ ['--v' as string]: r.v == null ? 0 : r.v / scaleTop }} /></span>
            <b className="hb-an-v n">{fmt(r.v)}</b>
          </div>
        ))}
      </div>
      <p className="t-small hb-an-note">{measure}. {compare}</p>

      <div className="hb-wdd" role="img" aria-label={spoken}>
        {wd.map((n, i) => (
          <div key={i} className={cx('hb-wdd-c', i === bestIdx && 'best')} aria-hidden="true">
            <span className="hb-wdd-n n">{n}</span>
            <i style={{ ['--v' as string]: top ? n / top : 0 }} />
            <span className="hb-wdd-l">{WD_SHORT[i]}</span>
          </div>
        ))}
      </div>
      <p className="t-small">
        {bestIdx >= 0 && total > 0
          ? `أكثر الأيام إنجازاً: ${WEEKDAYS[bestIdx]}، ${countWord(top, 'يوم')} من ${countWord(total, 'يوم')} منجزة. الأرقام عدد الأيام لا نسبتها.`
          : 'لا أيام منجزة في السجل بعد.'}
      </p>
    </section>
  )
}
