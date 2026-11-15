/* «تسجيل عادة»: the habits still due today, the current group first; a tap logs, then «تراجع».
   The last line is «عادة من هدف». On a desk it drops under the side panel's button; on a phone it is
   the sheet of the round button in its «+» mode. */
import { CURRENT_GROUP, HABIT_GROUPS, HABITS } from '@/data/mock'
import { actions, useStore } from '@/data/store'
import { useMock } from '@/mock/state'
import { hrefOf } from '@/router/router'
import { GroupHeader, HabitRow, Icon } from '@/ui'

export function QuickLogList() {
  const today = useStore((s) => s.habitToday)
  const { time } = useMock()
  const current = CURRENT_GROUP[time]
  const order = [current, ...HABIT_GROUPS.map((g) => g.key).filter((k) => k !== current)]
  const left = HABITS.filter((h) => today[h.code]?.state === 'due' && h.kind !== 'abstain')
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {left.length === 0 && <p className="t-label">لا عادات باقية اليوم.</p>}
      {order.map((g) => {
        const rows = left.filter((h) => h.group === g)
        if (!rows.length) return null
        const meta = HABIT_GROUPS.find((x) => x.key === g)!
        return (
          <div key={g} className="rows">
            <GroupHeader title={meta.title}>{g === current && <span className="now-tag">الآن</span>}</GroupHeader>
            {rows.map((h) => (
              <HabitRow key={h.code} habit={h} today={today[h.code]} compact onTick={() => actions.tickHabit(h.code)} onUntick={() => actions.untickHabit(h.code)} />
            ))}
          </div>
        )
      })}
      <a className="list-row" href={hrefOf('habits/new?source=goal')} onClick={() => actions.openQuickLog(false)}>
        <Icon name="target" /><span className="grow">عادة من هدف</span><Icon name="chev" />
      </a>
    </div>
  )
}
