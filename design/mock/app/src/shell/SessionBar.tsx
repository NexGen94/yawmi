/* The running session, visible from every page (م6): its kind, the time left, and a way back. */
import { useEffect, useState } from 'react'
import { actions, useStore } from '@/data/store'
import { hrefOf } from '@/router/router'
import { Icon, RollingNumber } from '@/ui'

function mmss(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function SessionBar() {
  const session = useStore((s) => s.session)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!session) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [session])
  if (!session) return null
  const left = session.endsAt - now
  const to = session.kind === 'focus' ? 'focus' : 'breath'
  return (
    <div className="sessbar glass" role="status" aria-label={`${session.kind === 'focus' ? 'جلسة تركيز' : 'جلسة تنفّس'} جارية: ${session.title}`}>
      <span className="live" aria-hidden="true" />
      <Icon name={session.kind === 'focus' ? 'timer' : 'wind'} size="s" />
      <span className="grow">{session.title}</span>
      {/* React Bits CountUp («roll»): the minutes roll when they change. Its digits are an inline-flex
          row, which reverses in RTL, so .time is direction:ltr (the RTL fix). */}
      <span className="time" aria-label={`الباقي ${mmss(left)}`}>
        {left > 0 ? (
          <>
            <RollingNumber to={Math.floor(Math.max(0, left) / 60000)} from={Math.floor(Math.max(0, left) / 60000)} mode="roll" trigger="load" duration={0.5} />
            <span aria-hidden="true">:{String(Math.floor((Math.max(0, left) % 60000) / 1000)).padStart(2, '0')}</span>
          </>
        ) : 'انتهت'}
      </span>
      <a className="open" href={hrefOf(to)} onClick={() => left <= 0 && actions.stopSession()}>عودة</a>
    </div>
  )
}
