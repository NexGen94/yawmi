/* شبكة السنة لكل عادة (م6، W8): يوم واحد في كل خانة، الأسابيع أعمدة، والأقدم عند اليمين.
   JTBD: حين أنظر إلى عادتي أريد أن أرى سنتها كلها بنظرة حتى أفرح بما تراكم وأرى أن يوماً فائتاً لا يمحو شيئاً.
   نمط WAI-ARIA grid: خانة واحدة في تسلسل Tab (roving tabindex). في الاتجاه العربي: السهم الأيمن إلى الأسبوع
   السابق، والأيسر إلى اللاحق، والأعلى والأسفل يوماً، وHome/End أول الصف وآخره (أقدم وأحدث أسبوع لليوم نفسه)،
   وPageUp/PageDown أربعة أسابيع. المسّ على الخانات الصغيرة يلتقط أقرب خانة (الهدف هو الشبكة كلها).
   الحالة بالشكل لا باللون وحده: ممتلئة منجزة · نصف ممتلئة جزء · شرطة راحة · حلقة فارغة لم تُسجَّل.
   تعيد استعمال رموز الخريطة الحرارية (--heat-*). لا أحمر: الفائت حلقة محايدة. */
import { useEffect, useRef, useState } from 'react'
import { TODAY, type Habit, type HabitToday } from '@/data/mock'
import { entryOn, isoOfOrd, ordOf, startOrdOf, todayEntry, type HabitsState } from '@/data/habits'
import { hijriLong, useShowHijri } from '@/lib/hijri'
import { useLayout } from '@/mock/layout'
import { Card, Kbd, cx } from '@/ui'
import { MONTHS } from '@/ui/words'
import { WEEKDAY_FULL } from './hb-format'

type Mark = 'done' | 'part' | 'rest' | 'miss' | 'none' | 'future'
const YEAR = +TODAY.iso.slice(0, 4)
const FIRST = ordOf(`${YEAR}-01-01`)
const LAST = ordOf(`${YEAR}-12-31`)
const TODAY_O = ordOf(TODAY.iso)
const WORD: Record<Mark, string> = { done: 'منجزة', part: 'جزء من الهدف', rest: 'يوم راحة', miss: 'لم تُسجَّل', none: 'قبل بداية العادة', future: 'لم يأتِ بعد' }

function markOf(h: Habit, o: number, s: HabitsState, t: HabitToday): Mark {
  if (o > TODAY_O) return 'future'
  if (o < startOrdOf(h)) return 'none'
  const e = o === TODAY_O ? todayEntry(h.code, t, s) : entryOn(h.code, isoOfOrd(o), s)
  if (!e) return 'none'
  return e.state === 'done' ? 'done' : e.state === 'partial' ? 'part' : e.state === 'skipped' || e.state === 'vacation' ? 'rest' : 'miss'
}

export function YearGrid({ h, s, t }: { h: Habit; s: HabitsState; t: HabitToday }) {
  const layout = useLayout()
  const hijriOn = useShowHijri()
  const [focus, setFocus] = useState(TODAY_O)
  const wrap = useRef<HTMLDivElement>(null)
  const wantFocus = useRef(false)

  // columns: whole weeks (Sunday first) from the one holding 1 January; a phone shows the last 26 weeks
  const firstSun = FIRST - new Date(FIRST * 86_400_000).getUTCDay()
  const weeks = Math.floor((LAST - firstSun) / 7) + 1
  const curWeek = Math.floor((TODAY_O - firstSun) / 7)
  const w0 = layout === 'phone' ? Math.max(0, curWeek - 25) : 0
  const w1 = layout === 'phone' ? curWeek : weeks - 1
  const cols = w1 - w0 + 1

  useEffect(() => {
    if (!wantFocus.current) return
    wantFocus.current = false
    wrap.current?.querySelector<HTMLElement>(`[data-o="${focus}"]`)?.focus()
  }, [focus])

  const inRange = (o: number) => o >= FIRST && o <= LAST && Math.floor((o - firstSun) / 7) >= w0 && Math.floor((o - firstSun) / 7) <= w1
  const move = (o: number, fromKey: boolean) => {
    let n = o
    // never leave the year (or the phone's window): stop at the edge
    if (!inRange(n)) n = Math.min(Math.max(n, FIRST), LAST)
    if (!inRange(n)) return
    wantFocus.current = fromKey
    setFocus(n)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const rtl = (e.currentTarget.closest('[dir]') as HTMLElement | null)?.dir !== 'ltr'
    let n: number
    switch (e.key) {
      case 'ArrowRight': n = focus + (rtl ? -7 : 7); break // the right edge is the earlier week
      case 'ArrowLeft': n = focus + (rtl ? 7 : -7); break
      case 'ArrowUp': n = focus - 1; break
      case 'ArrowDown': n = focus + 1; break
      case 'Home': n = focus - 7 * (Math.floor((focus - firstSun) / 7) - w0); break // the earliest week of this weekday's row
      case 'End': n = focus + 7 * (w1 - Math.floor((focus - firstSun) / 7)); break
      case 'PageUp': n = focus - 28; break
      case 'PageDown': n = focus + 28; break
      default: return
    }
    e.preventDefault()
    move(n, true)
  }
  // a tap lands on the nearest cell: the cells are small, so the grid is the target
  const onClick = (e: React.MouseEvent) => {
    const cells = wrap.current?.querySelectorAll<HTMLElement>('[role="gridcell"]')
    if (!cells) return
    let best: HTMLElement | null = null
    let bd = Infinity
    cells.forEach((c) => {
      const r = c.getBoundingClientRect()
      const d = Math.hypot(r.left + r.width / 2 - e.clientX, r.top + r.height / 2 - e.clientY)
      if (d < bd) { bd = d; best = c }
    })
    const o = best ? +((best as HTMLElement).dataset.o ?? 0) : 0
    if (o) setFocus(o)
  }

  const labels: { col: number; name: string }[] = []
  for (let c = w0; c <= w1; c++) {
    const sun = firstSun + c * 7
    for (let d = 0; d < 7; d++) {
      if (new Date((sun + d) * 86_400_000).getUTCDate() === 1 && sun + d >= FIRST) labels.push({ col: c - w0, name: MONTHS[new Date((sun + d) * 86_400_000).getUTCMonth()] })
    }
  }
  const dayWord = (o: number) => {
    const iso = isoOfOrd(o)
    const dt = new Date(o * 86_400_000)
    return `${WEEKDAY_FULL[dt.getUTCDay()]} ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]}${hijriOn ? ` (${hijriLong(iso)})` : ''}`
  }
  const fm = markOf(h, focus, s, t)
  const counts = { done: 0, part: 0, rest: 0, miss: 0 }
  for (let o = Math.max(FIRST, startOrdOf(h)); o <= TODAY_O; o++) { const m = markOf(h, o, s, t); if (m in counts) counts[m as keyof typeof counts]++ }

  return (
    <Card hue={h.hue} className="hb-year" aria-labelledby="hb-year-h">
      <div className="hb-ov-top">
        <h2 id="hb-year-h" className="hb-h">السنة</h2>
        <span className="t-small">{layout === 'phone' ? 'آخر 6 أشهر' : `${YEAR}`}</span>
      </div>
      <div ref={wrap} className="yg" style={{ ['--cols' as string]: cols }}>
        <div className="yg-months" aria-hidden="true">
          {labels.map((l) => <span key={l.col} style={{ gridColumn: l.col + 1 }}>{l.name}</span>)}
        </div>
        <div className="yg-rows" role="grid" aria-label={`سنة ${YEAR}: ${h.title}`} aria-describedby="yg-keys" onKeyDown={onKey} onClick={onClick}>
          {Array.from({ length: 7 }, (_, d) => (
            <div role="row" className="yg-row" key={d} aria-label={WEEKDAY_FULL[d]}>
              {Array.from({ length: cols }, (_, ci) => {
                const o = firstSun + (w0 + ci) * 7 + d
                if (o < FIRST || o > LAST) return <span key={ci} className="yg-pad" aria-hidden="true" />
                const m = markOf(h, o, s, t)
                return (
                  <div
                    key={ci} role="gridcell" data-o={o} tabIndex={o === focus ? 0 : -1} aria-selected={o === focus}
                    aria-current={o === TODAY_O ? 'date' : undefined} aria-label={`${dayWord(o)}: ${WORD[m]}`}
                    className={cx('yg-c', m, o === focus && 'sel', o === TODAY_O && 'now')}
                  />
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="t-label yg-read" aria-live="polite"><b>{dayWord(focus)}</b>: {WORD[fm]}.</p>
      <ul className="yg-legend" aria-label="دليل الشبكة">
        <li><i className="yg-c done" />منجزة</li><li><i className="yg-c part" />جزء</li><li><i className="yg-c rest" />يوم راحة</li><li><i className="yg-c miss" />لم تُسجَّل</li>
      </ul>
      <p className="t-small">{`${counts.done} يوماً منجزة هذه السنة${counts.rest ? `، و${counts.rest} يوم راحة` : ''}. يوم لم يُسجَّل لا يمحو ما بُني.`}</p>
      <p id="yg-keys" className="t-small yg-keys">الأسهم تنقلك بين الأيام والأسابيع، و<bdi><Kbd>PageUp</Kbd></bdi> و<bdi><Kbd>PageDown</Kbd></bdi> أربعة أسابيع.</p>
      <p className="t-small yg-touch">على اللمس: شريط «الأيام» أعلاه يعطي أيام الأسبوع بأهداف 44px، وهنا اللمس يلتقط أقرب خانة.</p>
    </Card>
  )
}
