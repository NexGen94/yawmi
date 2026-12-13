/* «نظرة»: the board's habits card. The week (habits × 7 days, the four figures) or the month
   (the calendar and three figures), one at a time with a segmented switch, and arrows to the period
   before. The week follows the list above it: the same habits, in the same filter. */
import { useState } from 'react'
import { HABIT_MONTH_STATS, HABIT_WEEK_STATS, NOVEMBER_MARKS, WEEK_DAYS, type Habit, type HabitToday } from '@/data/mock'
import { useHabits } from '@/data/habits'
import { CalendarLegend, Card, IconButton, MonthCalendar, Segmented, StatNumber, Stats, WEEKDAYS, MONTHS } from '@/ui'
import { extraOf, todayOf } from './hb-store'
import { BoardLegend, HabitBoard, type BoardCol, type BoardRow } from './HabitBoard'
import { TODAY_DAY, monthKinds, weekKinds } from './board-model'
import { OCTOBER_MARKS, OCTOBER_STATS, PREV_WEEK_DAYS, PREV_WEEK_STATS, prevWeekString } from './mock-extra'

/** Today's square follows what was logged a moment ago. */
export function liveWeek(h: Habit, t: HabitToday): string {
  const last = t.state === 'done' ? '1' : t.state === 'pending' ? 'p' : t.state === 'skipped' || t.state === 'vacation' ? 's' : h.week[6] === '-' ? '-' : 't'
  return h.week.slice(0, 6) + last
}

export type OverviewView = 'week' | 'month'

const WEEK_NAMES = ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد']
/** the one letter of each weekday, for the board's head (the full name stays in the spoken label and `abbr`) */
const WEEK_LETTER = ['ن', 'ث', 'ر', 'خ', 'ج', 'س', 'ح']

export function Overview({ habits, today, view, onView, headingLevel = 2 }: {
  habits: Habit[]
  today: Record<string, HabitToday>
  view: OverviewView
  onView: (v: OverviewView) => void
  headingLevel?: 2 | 3
}) {
  const [weekBack, setWeekBack] = useState(0)
  const [monthBack, setMonthBack] = useState(0)
  const [day, setDay] = useState<number | undefined>(undefined)
  const H = `h${headingLevel}` as 'h2'
  const rows = habits.filter((h) => !h.archived)
  const hs = useHabits((x) => x)
  const nameOf = (h: Habit) => extraOf(h.code).short || h.title

  const ws = weekBack === 0 ? HABIT_WEEK_STATS : PREV_WEEK_STATS
  const days = weekBack === 0 ? WEEK_DAYS.map((d) => d.day) : PREV_WEEK_DAYS
  const ms = monthBack === 0 ? HABIT_MONTH_STATS : OCTOBER_STATS

  return (
    <Card hue="hab" className="hb-ov" aria-labelledby="hb-ov-h">
      <div className="hb-ov-top">
        <H id="hb-ov-h" className="hb-h">نظرة على العادات</H>
        <Segmented label="مدة النظرة" layout="fit" value={view} onChange={(v) => onView(v as OverviewView)} options={[{ id: 'week', label: 'الأسبوع' }, { id: 'month', label: 'الشهر' }]} />
      </div>

      {view === 'week' ? (
        <section aria-label="الأسبوع">
          <div className="cal-h hb-nav">
            <IconButton icon="back" label="الأسبوع السابق" onClick={() => setWeekBack(1)} disabled={weekBack === 1} />
            <h3 aria-live="polite">{weekBack === 0 ? '9 – 15 نوفمبر' : '2 – 8 نوفمبر'}</h3>
            <IconButton icon="chev" label="الأسبوع التالي" onClick={() => setWeekBack(0)} disabled={weekBack === 0} />
          </div>
          {rows.length === 0 ? (
            <p className="t-label hb-none">لا عادة في هذا العرض.</p>
          ) : (
            <HabitBoard
              caption={`شبكة الأسبوع: ${weekBack === 0 ? '9 – 15 نوفمبر' : '2 – 8 نوفمبر'}`}
              cols={days.map((d, i): BoardCol => ({ key: String(d), label: WEEK_LETTER[i] ?? '', sub: String(d), spoken: `${WEEK_NAMES[i]} ${d} نوفمبر`, today: weekBack === 0 && i === days.length - 1 }))}
              rows={rows.map((h): BoardRow => ({ code: h.code, name: nameOf(h), icon: h.icon, hue: h.hue, cells: weekKinds(weekBack === 0 ? liveWeek(h, todayOf(today, h.code)) : prevWeekString(h)) }))}
            />
          )}
          <BoardLegend />
          <Stats>
            <StatNumber value={ws.rate} unit="%" label="نسبة الإنجاز" hue="hab" />
            <StatNumber value={ws.logs} label="التسجيلات" hue="foc" />
            <StatNumber value={ws.bestStreak} label="أطول سلسلة" hue="moo" />
            <StatNumber value={ws.perfectDays} label="الأيام الكاملة" hue="bre" />
          </Stats>
          {weekBack === 1 && <p className="t-small hb-foot">أسبوع منتهٍ: الأرقام لكل العادات السارية فيه.</p>}
        </section>
      ) : (
        <section aria-label="الشهر">
          <div className="cal-h hb-nav">
            <IconButton icon="back" label="الشهر السابق" onClick={() => { setMonthBack(1); setDay(undefined) }} disabled={monthBack === 1} />
            <h3 aria-live="polite">{monthBack === 0 ? 'نوفمبر 2026' : 'أكتوبر 2026'}</h3>
            <IconButton icon="chev" label="الشهر التالي" onClick={() => { setMonthBack(0); setDay(undefined) }} disabled={monthBack === 0} />
          </div>
          <MonthCalendar
            month={monthBack === 0 ? 11 : 10}
            today={monthBack === 0 ? 15 : 31}
            marks={monthBack === 0 ? NOVEMBER_MARKS : OCTOBER_MARKS}
            selected={day}
            onSelect={(d) => setDay(d === day ? undefined : d)}
          />
          <CalendarLegend words={monthBack === 1 ? { off: 'خارج الدورة' } : undefined} />
          <p className="t-label hb-dayline" aria-live="polite">{dayLine(monthBack, day)}</p>
          {rows.length > 0 && (
            <>
              <h4 className="hb-sub">لوحة العادات في الشهر</h4>
              <HabitBoard
                wide
                caption={`شبكة الشهر: ${monthBack === 0 ? 'نوفمبر 2026' : 'أكتوبر 2026'}`}
                cols={Array.from({ length: monthBack === 0 ? 30 : 31 }, (_, i): BoardCol => {
                  const d = i + 1
                  const m = monthBack === 0 ? 11 : 10
                  return { key: String(d), label: String(d), spoken: `${WEEKDAYS[new Date(2026, m - 1, d).getDay()]} ${d} ${MONTHS[m - 1]}`, today: monthBack === 0 && d === TODAY_DAY }
                })}
                rows={rows.map((h): BoardRow => ({ code: h.code, name: nameOf(h), icon: h.icon, hue: h.hue, cells: monthKinds(h, monthBack === 0 ? 11 : 10, hs, todayOf(today, h.code)) }))}
              />
              <BoardLegend />
            </>
          )}
          <Stats cols={3}>
            <StatNumber value={ms.rate} unit="%" label="معدّل الشهر" hue="hab" />
            <StatNumber value={ms.bestStreak} label="أطول سلسلة" hue="moo" />
            <StatNumber value={ms.perfectDays} label="الأيام الكاملة" hue="bre" />
          </Stats>
        </section>
      )}
    </Card>
  )
}

function dayLine(back: number, day?: number): string {
  if (back === 1) return day === 31 ? '31 أكتوبر: أول يوم في الدورة، وكل العادات منجزة.' : 'بدأت الدورة في 31 أكتوبر، فلا علامة قبله.'
  if (!day) return 'يُختار يوم لمعرفة ما أُنجز فيه.'
  const m = NOVEMBER_MARKS[day - 1]
  if (day === 15) return '15 نوفمبر، اليوم: يكتمل بآخر عادة تُسجَّل.'
  return `${day} نوفمبر: ${m === 2 ? 'كل العادات المجدولة منجزة' : m === 1 ? 'بعض العادات منجزة' : 'لم تُسجَّل عادة'}.`
}
