/* The meditation's own drawing, shared by the idle card (a preview) and the session. */
import type { CSSProperties } from 'react'
import { cx } from '@/ui'

/** A thin line that fills from the start side (right) by the share of the session spent, with a tick
 *  for each interval bell (passed ticks take the teal); a soft oval glow sits at the edge while it runs.
 *  When a bell rings one ripple spreads from the edge; at the end a second one follows a second later
 *  (its own element and delay). `rippleKey` (the ring's time) restarts them; none under reduced motion
 *  (the caller passes 0): the bell's tick on the line stays. The glow is an oval, never a circle, so it
 *  never recalls the breathing orb. */
export function StillLine({ p, marks, live, rippleKey, double, label }: { p: number; marks: number[]; live?: boolean; rippleKey?: number; double?: boolean; label: string }) {
  const style = { ['--p' as string]: Math.max(0, Math.min(1, p)) } as CSSProperties
  return (
    <div className={cx('mt-line', live && 'live')} style={style} role="img" aria-label={label}>
      <span className="mt-track" />
      <span className="mt-fill" />
      {marks.map((m) => <i key={m} className={cx('mt-tick', p >= m && 'on')} style={{ ['--at' as string]: m } as CSSProperties} />)}
      {live && <span className="mt-head" />}
      {rippleKey ? <span key={`a${rippleKey}`} className="mt-ripple" /> : null}
      {rippleKey && double ? <span key={`b${rippleKey}`} className="mt-ripple r2" /> : null}
    </div>
  )
}
