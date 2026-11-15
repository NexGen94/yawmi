/* The mood figures of this group, built from the board's own pieces: the five faces' colours
   (--f1…--f5, the mood scale the board already draws) as dots like the heatmap's, a month read with
   the names of the days (ع16: the year grid of 4px cells is unreadable at 390), the year as twelve
   small months, and the mood on a habit's days against the other days. Time runs right to left.
   Every figure has a spoken sentence; the level never rests on colour alone (a face legend, words,
   and each cell's label). */
import { DAY_NAMES, MOOD_WORDS, TODAY, type Hue, type IconName } from '@/data/mock'
import { Face, Icon, countWord, cx } from '@/ui'

/** «يوم واحد مسجّل»، «يومان مسجّلان»، «5 أيام مسجّلة»، «12 يوماً مسجّلاً» */
const loggedDays = (n: number) => (n === 1 ? 'يوم واحد مسجّل' : n === 2 ? 'يومان مسجّلان' : n % 100 >= 3 && n % 100 <= 10 ? `${n} أيام مسجّلة` : `${n} يوماً مسجّلاً`)
import { MONTHS } from './mock-extra'

const word = (v: number) => (v === 1 ? 'صعب' : v === 5 ? 'رائع' : String(v))

/** The five faces as the key of the dots. */
export function MoodLegend() {
  return (
    <div className="mo-legend" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((v) => (
        <span key={v}><i className={`mo-dot f${v}`} />{MOOD_WORDS[v - 1]}</span>
      ))}
      <span><i className="mo-dot none" />لم يُسجَّل</span>
    </div>
  )
}

/** The last 30 days as a calendar from Sunday (at the right), each day a dot of its mood. */
export function MoodMonth({ days }: { days: { iso: string; day: number; month: number; weekday: number; mood: number }[] }) {
  const lead = days[0].weekday
  const logged = days.filter((d) => d.mood > 0)
  const avg = logged.reduce((a, d) => a + d.mood, 0) / (logged.length || 1)
  return (
    <div>
      <div className="mo-cal" role="table" aria-label={`المزاج في آخر 30 يوماً: ${loggedDays(logged.length)}، والمتوسط ${avg.toFixed(1)} من 5`}>
        <div role="row" style={{ display: 'contents' }}>
          {DAY_NAMES.map((n) => <span key={n} role="columnheader" className="mo-dn">{n}</span>)}
        </div>
        <div role="row" style={{ display: 'contents' }}>
          {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} role="presentation" />)}
          {days.map((d, i) => {
            const today = i === days.length - 1
            const label = `${d.day} ${MONTHS[d.month - 1]}: ${d.mood ? `المزاج ${word(d.mood)} من 5` : 'لم يُسجَّل'}`
            return (
              <span key={d.iso} role="cell" className={cx('mo-c', today && 'today')} aria-label={label} title={label}>
                <span className="n">{d.day}</span>
                <i className={cx('mo-dot', d.mood ? `f${d.mood}` : 'none')} />
              </span>
            )
          })}
        </div>
      </div>
      <MoodLegend />
    </div>
  )
}

/** The year as twelve small months of dots (Sunday first). Months before the first log are faint. */
export function MoodYear({ year, byIso }: { year: number; byIso: Map<string, number> }) {
  const todayIso = TODAY.iso
  return (
    <div className="mo-year">
      {MONTHS.map((name, m) => {
        const len = new Date(year, m + 1, 0).getDate()
        const lead = new Date(year, m, 1).getDay()
        let count = 0
        let sum = 0
        const cells = Array.from({ length: len }, (_, i) => {
          const iso = `${year}-${String(m + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`
          const v = byIso.get(iso) ?? 0
          if (v) { count++; sum += v }
          const future = iso > todayIso
          return <i key={iso} className={cx('mo-dot', v ? `f${v}` : future ? 'future' : 'none', iso === todayIso && 'now')} />
        })
        const spoken = count ? `${name}: ${loggedDays(count)}، والمتوسط ${(sum / count).toFixed(1)} من 5` : `${name}: لا تسجيل`
        return (
          <div key={name} className={cx('mo-m', !count && 'quiet')} role="img" aria-label={spoken} title={spoken}>
            <span className="mo-mn">{name}</span>
            <div className="mo-mg">
              {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
              {cells}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** The mean mood on the days of a habit against the other days, on the 1–5 scale. Describes, never explains. */
export function MoodCompare({ rows }: { rows: { code: string; title: string; icon: IconName; hue: Hue; withAvg: number; withoutAvg: number; days: number }[] }) {
  return (
    <div className="mo-cmp">
      {rows.map((r) => (
        <div key={r.code} className="mo-row" role="group" aria-label={`${r.title}: ${r.withAvg} في أيامها، و${r.withoutAvg} في غيرها، للوعي الذاتي`}>
          <div className="mo-row-h">
            <span className={`tile t-${r.hue}`}><Icon name={r.icon} /></span>
            <b className="grow">{r.title}</b>
            <span className="t-small">{countWord(r.days, 'يوم')}</span>
          </div>
          <div className="mo-bars" aria-hidden="true">
            <span className="mo-bl">في أيامها</span>
            <span className="mo-track"><i className="mo-with" style={{ ['--p' as string]: `${(r.withAvg / 5) * 100}%` }} /></span>
            <span className="n">{r.withAvg}</span>
            <span className="mo-bl">في غيرها</span>
            <span className="mo-track"><i className="mo-without" style={{ ['--p' as string]: `${(r.withoutAvg / 5) * 100}%` }} /></span>
            <span className="n">{r.withoutAvg}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

/** A small face beside a mood value in the journal. */
export function MoodMark({ value }: { value: number }) {
  return (
    <span className="mo-mark" role="img" aria-label={`المزاج ${word(value)} من 5`}>
      <Face level={value as 1 | 2 | 3 | 4 | 5} />
      <span className="n" aria-hidden="true">{value}</span>
    </span>
  )
}
