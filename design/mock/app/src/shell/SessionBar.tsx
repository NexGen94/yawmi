/* The running session, visible from every page (م6): its kind, the time left, and a way back.
   Past its planned time a focus session keeps running (the real app counts up): the bar shows the
   overflow «+m:ss» and a tap opens the session, where «إنهاء» or «تمديد» is chosen. The bar never
   stops a session by itself. */
import { useEffect, useState } from 'react'
import type { IconName } from '@/data/mock'
import { useStore, type SessionKind } from '@/data/store'
import { hrefOf } from '@/router/router'
import { Icon, RollingNumber } from '@/ui'

/** Each kind's icon, name and page (features round: meditation, the seated figure, R13). */
const KIND: Record<SessionKind, { icon: IconName; word: string; to: string }> = {
  focus: { icon: 'timer', word: 'جلسة تركيز', to: 'focus/session' },
  breath: { icon: 'wind', word: 'جلسة تنفّس', to: 'breath/session' },
  meditate: { icon: 'seated', word: 'جلسة تأمل', to: 'meditate/session' },
}

function mmss(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function SessionBar() {
  const session = useStore((s) => s.session)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!session) return
    setNow(Date.now())
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [session])
  if (!session) return null
  const left = session.endsAt - now
  const over = left <= 0
  const k = KIND[session.kind]
  // a meditation ends with its bell: past its time it says «انتهت», never an overflow (meditation §4.1)
  const ended = over && session.kind === 'meditate'
  return (
    // not a live region: its time changes every second (06-review م4). The time is a timer, silent.
    <div className={`sessbar glass ${over && !ended ? 'over' : ''}`} role="group" aria-label={`${k.word} ${ended ? 'انتهت' : 'جارية'}: ${session.title}`}>
      <span className="live" aria-hidden="true" />
      <Icon name={k.icon} size="s" />
      <span className="grow">{session.title}</span>
      {/* React Bits CountUp («roll»): the minutes roll when they change. Its digits are an inline-flex
          row, which reverses in RTL, so .time is direction:ltr (the RTL fix). */}
      <span className="time" role="timer" aria-live="off" aria-label={ended ? 'انتهت الجلسة' : over ? `تجاوز المقرر بـ${mmss(-left)}` : `الباقي ${mmss(left)}`}>
        {ended ? (
          <span aria-hidden="true">انتهت</span>
        ) : over ? (
          <span aria-hidden="true">+{mmss(-left)}</span>
        ) : (
          <>
            <RollingNumber to={Math.floor(left / 60000)} from={Math.floor(left / 60000)} mode="roll" trigger="load" duration={0.5} />
            <span aria-hidden="true">:{String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}</span>
          </>
        )}
      </span>
      <a className="open" href={hrefOf(k.to)}>{over ? 'فتح الجلسة' : 'عودة'}</a>
    </div>
  )
}
