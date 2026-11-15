/* The day as a page sees it: the mock's time of day joined with what the person did today. */
import { useStore } from '@/data/store'
import { CLOCKS, useMock, type DayClock } from './state'

export interface DayView extends DayClock {
  morningSaved: boolean
  dayClosed: boolean
  /** The next step of the home page (02-ia §2.5): what the ONE prominent button does. */
  next: 'morning' | 'focus' | 'close' | 'closed'
}

export function useDay(): DayView {
  const { time } = useMock()
  const morningSaved = useStore((s) => s.morningSaved)
  const dayClosed = useStore((s) => s.dayClosed)
  const c = CLOCKS[time]
  let next: DayView['next']
  if (dayClosed) next = 'closed'
  else if (c.beforeSwitch && !morningSaved) next = 'morning'
  else if (c.beforeSwitch) next = 'focus'
  else next = 'close'
  return { ...c, morningSaved, dayClosed, next }
}
