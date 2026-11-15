/* The running session, visible from every page (م6): its kind, the time left, and a way back.
   Past its planned time a focus session keeps running (the real app counts up): the bar shows the
   overflow «+m:ss» and a tap opens the session, where «إنهاء» or «تمديد» is chosen. The bar never
   stops a session by itself. */
import { useEffect, useState } from 'react'
import { useStore } from '@/data/store'
import { hrefOf } from '@/router/router'
import { Icon, RollingNumber } from '@/ui'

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
  const to = session.kind === 'focus' ? 'focus/session' : 'breath/session'
  const kind = session.kind === 'focus' ? 'جلسة تركيز' : 'جلسة تنفّس'
  return (
    // not a live region: its time changes every second (06-review م4). The time is a timer, silent.
    <div className={`sessbar glass ${over ? 'over' : ''}`} role="group" aria-label={`${kind} جارية: ${session.title}`}>
      <span className="live" aria-hidden="true" />
      <Icon name={session.kind === 'focus' ? 'timer' : 'wind'} size="s" />
      <span className="grow">{session.title}</span>
      {/* React Bits CountUp («roll»): the minutes roll when they change. Its digits are an inline-flex
          row, which reverses in RTL, so .time is direction:ltr (the RTL fix). */}
      <span className="time" role="timer" aria-live="off" aria-label={over ? `تجاوز المقرر بـ${mmss(-left)}` : `الباقي ${mmss(left)}`}>
        {over ? (
          <span aria-hidden="true">+{mmss(-left)}</span>
        ) : (
          <>
            <RollingNumber to={Math.floor(left / 60000)} from={Math.floor(left / 60000)} mode="roll" trigger="load" duration={0.5} />
            <span aria-hidden="true">:{String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}</span>
          </>
        )}
      </span>
      <a className="open" href={hrefOf(to)}>{over ? 'فتح الجلسة' : 'عودة'}</a>
    </div>
  )
}
