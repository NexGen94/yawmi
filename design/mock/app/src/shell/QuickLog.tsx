/* «تسجيل عادة»: the habits still due today, the current group first; a tap logs, then «تراجع».
   The last lines are «مهمة جديدة» and «عادة من هدف». On a desk it drops under the side panel's button; on a phone it is
   the sheet of the round button in its «+» mode. */
import { CURRENT_GROUP, HABIT_GROUPS, type HabitToday } from '@/data/mock'
import { useLiveHabits } from '@/data/habits'
import { actions, useStore } from '@/data/store'
import { useMock } from '@/mock/state'
import { hrefOf } from '@/router/router'
import { GroupHeader, HabitRow, Icon } from '@/ui'
import { openPalette } from './palette-state'

const DUE: HabitToday = { state: 'due', value: 0 }

export function QuickLogList() {
  const today = useStore((s) => s.habitToday)
  const { time } = useMock()
  const current = CURRENT_GROUP[time]
  const order = [current, ...HABIT_GROUPS.map((g) => g.key).filter((k) => k !== current)]
  // the live list: a habit created in the editor is in the quick log too (features round)
  const habits = useLiveHabits()
  // a created habit has no row in the store yet: it starts due
  const todayOf = (code: string) => today[code] ?? DUE
  const left = habits.filter((h) => todayOf(h.code).state === 'due' && h.kind !== 'abstain')
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {/* the way to the command palette on a phone (no keyboard): quick add by words, and every page and action */}
      <button type="button" className="list-row" onClick={() => { actions.openQuickLog(false); window.setTimeout(() => openPalette(), 0) }}>
        <Icon name="search" /><span className="grow">إضافة سريعة بالكلمات، أو الانتقال</span><Icon name="chev" />
      </button>
      {left.length === 0 && <p className="t-label">لا عادات باقية اليوم.</p>}
      {order.map((g) => {
        const rows = left.filter((h) => h.group === g)
        if (!rows.length) return null
        const meta = HABIT_GROUPS.find((x) => x.key === g)!
        return (
          <div key={g} className="rows">
            <GroupHeader title={meta.title}>{g === current && <span className="now-tag">الآن</span>}</GroupHeader>
            {rows.map((h) => (
              <HabitRow key={h.code} habit={h} today={todayOf(h.code)} compact onTick={() => actions.tickHabit(h.code)} onUntick={() => actions.untickHabit(h.code)} />
            ))}
          </div>
        )
      })}
      <a className="list-row" href={hrefOf('tasks?new=1')} onClick={() => actions.openQuickLog(false)}>
        <Icon name="tasks" /><span className="grow">مهمة جديدة</span><Icon name="chev" />
      </a>
      <a className="list-row" href={hrefOf('habits/new?source=goal')} onClick={() => actions.openQuickLog(false)}>
        <Icon name="target" /><span className="grow">عادة من هدف</span><Icon name="chev" />
      </a>
    </div>
  )
}
