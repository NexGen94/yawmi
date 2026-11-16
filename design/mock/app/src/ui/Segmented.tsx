/* The segmented control: one tool for every single choice between 2–5 views (الصباح والمساء،
   7 أيام و30 يوماً، عروض الأهداف، العادات والأهداف والمراجعة). The chosen option slides into place
   (Motion Primitives «animated-background»); it jumps under reduced motion. */
import { useEffect, useRef } from 'react'
import { AnimatedBackground } from '@/components/ui/animated-background'
import type { IconName } from '@/data/mock'
import { hrefOf } from '@/router/router'
import { Icon } from './Icon'
import { cx } from './primitives'

export interface SegOption {
  id: string
  label: string
  icon?: IconName
  /** a hash route: the option is a link (aria-current) instead of a toggle (aria-pressed) */
  to?: string
  disabled?: boolean
}

export interface SegmentedProps {
  label: string
  options: SegOption[]
  value: string
  onChange?: (id: string) => void
  /** 'fill' equal columns over the width · 'fit' as wide as the labels · 'wrap' wraps on narrow widths
   *  · 'scroll' one row that scrolls sideways when it does not fit (the five goal views on a phone, gate B:
   *  no second row; the chosen option is scrolled into the strip) */
  layout?: 'fill' | 'fit' | 'wrap' | 'scroll'
  className?: string
}

export function Segmented({ label, options, value, onChange, layout = 'fill', className }: SegmentedProps) {
  const links = options.some((o) => o.to)
  const box = useRef<HTMLDivElement>(null)
  // 'scroll': the chosen option is brought into the strip (horizontally only, the page does not move)
  useEffect(() => {
    const el = box.current
    if (layout !== 'scroll' || !el) return
    const on = el.querySelector<HTMLElement>('.opt[aria-pressed="true"], .opt[aria-current="page"]')
    if (!on) return
    const b = el.getBoundingClientRect(), r = on.getBoundingClientRect()
    if (r.left < b.left) el.scrollLeft -= b.left - r.left + 4
    else if (r.right > b.right) el.scrollLeft += r.right - b.right + 4
  }, [layout, value])
  return (
    <div ref={box} className={cx('segc', layout === 'fit' && 'fit', layout === 'wrap' && 'wrap', layout === 'scroll' && 'scroll', className)} role="group" aria-label={label}>
      <AnimatedBackground defaultValue={value} className="pill" transition={{ type: 'spring', bounce: 0.15, duration: 0.3 }} onValueChange={(id) => id && !links && onChange?.(id)}>
        {options.map((o) =>
          o.to ? (
            <a key={o.id} data-id={o.id} href={hrefOf(o.to)} className="opt" aria-current={o.id === value ? 'page' : undefined}>
              <span className="lab">{o.icon && <Icon name={o.icon} size="s" />}{o.label}</span>
            </a>
          ) : (
            <button key={o.id} data-id={o.id} type="button" className="opt" aria-pressed={o.id === value} disabled={o.disabled}>
              <span className="lab">{o.icon && <Icon name={o.icon} size="s" />}{o.label}</span>
            </button>
          ),
        )}
      </AnimatedBackground>
    </div>
  )
}
