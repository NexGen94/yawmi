/* «الآفاق»: five lines from the nearest to the farthest: اليوم، الأسبوع، الشهر، الدورة، الخطة. Each
   says what is in it in one sentence (the app's own wording); a line with nothing says «لا شيء
   مستحق». The day line reads today's priorities and habits (the live store), the cycle and the
   plan carry a thin bar of how far along they are. */
import { MORNING_ENTRY, TODAY, type Hue, type IconName } from '@/data/mock'
import { useLiveHabits } from '@/data/habits'
import { useStore } from '@/data/store'
import { useDay } from '@/mock/day'
import { Card, SegBar, Tile, countWord } from '@/ui'
import { PLAN } from './mock-extra'
import { allMilestones, dayLabel, daysBetween, useGoals } from './model'

const NOTHING = 'لا شيء مستحق'
const milestonesWord = (n: number) => (n === 1 ? 'محطة واحدة مستحقة' : n === 2 ? 'محطتان مستحقتان' : n <= 10 ? `${n} محطات مستحقة` : `${n} محطة مستحقة`)
const habitsWord = (n: number) => (n === 0 ? 'لا عادات باقية' : n === 1 ? 'عادة واحدة باقية' : n === 2 ? 'عادتان باقيتان' : n <= 10 ? `${n} عادات باقية` : `${n} عادة باقية`)
const prioritiesWord = (n: number) => (n === 0 ? 'لا أولويات مفتوحة' : n === 1 ? 'أولوية واحدة مفتوحة' : n === 2 ? 'أولويتان مفتوحتان' : `${n} أولويات مفتوحة`)

export function HorizonsView() {
  const today = useStore((s) => s.habitToday)
  const HABITS = useLiveHabits() // (Task 7) the live list, created habits included
  const day = useDay()
  const ms = useGoals((s) => s.milestones)
  const open = allMilestones(ms).filter((m) => !m.done && daysBetween(TODAY.iso, m.dueIso) >= 0)
  const weekEnd = 6 // Sunday to Saturday: today is Sunday
  const week = open.filter((m) => daysBetween(TODAY.iso, m.dueIso) <= weekEnd)
  const month = open.filter((m) => m.dueIso.slice(0, 7) === TODAY.iso.slice(0, 7))
  const left = HABITS.filter((h) => !['done', 'pending', 'skipped'].includes(today[h.code]?.state) && h.kind !== 'abstain').length
  const priorities = day.morningSaved ? MORNING_ENTRY.priorities.length - (day.time === 'evening' ? 1 : 0) : null
  const all = allMilestones(ms)
  const planDone = all.filter((m) => m.done).length
  const planDays = daysBetween(PLAN.start, PLAN.end)
  const daysLeft = daysBetween(TODAY.iso, PLAN.end)
  const cyc = TODAY.cycle

  const lines: { key: string; label: string; icon: IconName; hue: Hue; text: string; bar?: { v: number; spoken: string; cap: string } }[] = [
    {
      key: 'day', label: 'اليوم', icon: 'sun', hue: 'moo',
      text: priorities == null ? `الصباح لم يُحفظ بعد، و${habitsWord(left)}` : priorities === 0 && left === 0 ? NOTHING : `${prioritiesWord(priorities)}، و${habitsWord(left)}`,
    },
    { key: 'week', label: 'الأسبوع', icon: 'cal', hue: 'foc', text: week.length ? `${milestonesWord(week.length)}، أقربها ${week[0].title}` : NOTHING },
    { key: 'month', label: 'الشهر', icon: 'cal', hue: 'hab', text: month.length ? milestonesWord(month.length) : NOTHING },
    {
      key: 'cycle', label: 'الدورة', icon: 'layers', hue: 'bre', text: `الدورة ${cyc.number}: اليوم ${cyc.day} من ${cyc.length}`,
      bar: { v: (cyc.day / cyc.length) * 100, cap: 'من الدورة', spoken: `مضى ${cyc.day} يوماً من ${cyc.length} في الدورة ${cyc.number}` },
    },
    {
      key: 'plan', label: 'الخطة', icon: 'flag', hue: 'ink', text: `${planDone} من ${countWord(all.length, 'محطة')} · ${countWord(daysLeft, 'يوم')} حتى ${dayLabel(PLAN.end)}`,
      bar: { v: Math.max(1, ((planDays - daysLeft) / planDays) * 100), cap: 'من الخطة', spoken: `مضى ${planDays - daysLeft} يوماً من ${planDays} في الخطة` },
    },
  ]

  return (
    <Card className="gl-hz">
      <ol className="gl-hz-list">
        {lines.map((l) => (
          <li key={l.key} className="gl-hz-row">
            <Tile icon={l.icon} hue={l.hue} round />
            <div className="grow">
              <h2>{l.label}</h2>
              <p>{l.text}</p>
              {l.bar && <SegBar value={l.bar.v} hue={l.hue === 'ink' ? 'foc' : l.hue} icon={l.icon} caption={l.bar.cap} spoken={l.bar.spoken} inset />}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  )
}
