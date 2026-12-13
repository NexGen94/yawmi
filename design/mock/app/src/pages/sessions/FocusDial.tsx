/* The visual timer of the focus session (W23): a large disc that drains as time passes, inside a ring
   that shortens with it, so the time left can be read at a glance without reading a number. Pure
   markup: the caller computes `remaining` (0 to 1) from the clock; under reduced motion it passes the
   value rounded to the minute and the transitions are off (sessions.css), so the dial is a still
   picture updated once a minute. The mirrored direction is the app's (the ring starts at the top and
   runs anticlockwise, as the ui Ring does in RTL). `children` sit on the glass face in the middle. */
import type { CSSProperties, ReactNode } from 'react'

const TICKS = Array.from({ length: 12 }, (_, i) => i)

export function FocusDial({ remaining, over, paused, label, children }: {
  /** the share of the planned time that is left: 1 at the start, 0 at the end */
  remaining: number
  /** past the planned time: the ring stays full and the disc is empty */
  over?: boolean
  paused?: boolean
  /** the spoken sentence (the dial itself is a picture) */
  label: string
  children: ReactNode
}) {
  const r = over ? 0 : Math.max(0, Math.min(1, remaining))
  return (
    <div className="fx-dial" data-paused={paused ? 'true' : undefined} data-over={over ? 'true' : undefined} style={{ ['--f' as string]: r } as CSSProperties}>
      <span className="fx-pic" role="img" aria-label={label}>
        <svg viewBox="0 0 200 200" aria-hidden="true">
          <circle className="fx-track" cx="100" cy="100" r="93" />
          {TICKS.map((i) => <line key={i} className={i % 3 === 0 ? 'fx-tick long' : 'fx-tick'} x1="100" y1="22" x2="100" y2={i % 3 === 0 ? 31 : 27} transform={`rotate(${i * 30} 100 100)`} />)}
          {(over || r > 0) && <circle className="fx-arc" cx="100" cy="100" r="93" pathLength={100} style={{ strokeDasharray: `${over ? 100 : r * 100} 100` }} />}
        </svg>
        <span className="fx-base" />
        <span className="fx-wedge" />
      </span>
      <div className="fx-face glass strong">{children}</div>
    </div>
  )
}
