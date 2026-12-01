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
  /** 'fill' equal columns over the width · 'fit' as wide as the labels · 'scroll' one row that scrolls
   *  sideways when it does not fit, its hidden edge faded, the chosen option scrolled into it (gate B: the
   *  former 'wrap', which put options on a second row at 390, is gone; every such switcher scrolls) */
  layout?: 'fill' | 'fit' | 'scroll'
  className?: string
}

export function Segmented({ label, options, value, onChange, layout = 'fill', className }: SegmentedProps) {
  const links = options.some((o) => o.to)
  const box = useRef<HTMLDivElement>(null)
  // 'scroll': the chosen option is brought into the strip (horizontally only, the page never moves), again
  // once the fonts are in and whenever the strip resizes (gate B: before the fonts loaded the chosen
  // option fitted, then grew past the edge); data-more-start / data-more-end fade the edge that hides more
  useEffect(() => {
    const el = box.current
    if (layout !== 'scroll' || !el) return
    const FADE = 32
    const reveal = () => {
      const on = el.querySelector<HTMLElement>('.opt[aria-pressed="true"], .opt[aria-current="page"]')
      if (!on) return
      const b = el.getBoundingClientRect(), r = on.getBoundingClientRect()
      if (r.left < b.left + FADE) el.scrollLeft -= b.left + FADE - r.left
      else if (r.right > b.right - FADE) el.scrollLeft += r.right - (b.right - FADE)
    }
    const edges = () => {
      const max = el.scrollWidth - el.clientWidth
      const pos = Math.abs(el.scrollLeft) // RTL: 0 at the start (the right), negative toward the end
      el.dataset.moreStart = String(max > 1 && pos > 1)
      el.dataset.moreEnd = String(max > 1 && pos < max - 1)
    }
    const both = () => { reveal(); edges() }
    both()
    const ro = new ResizeObserver(both)
    ro.observe(el)
    el.addEventListener('scroll', edges, { passive: true })
    let live = true
    document.fonts?.ready.then(() => { if (live) both() })
    return () => { live = false; ro.disconnect(); el.removeEventListener('scroll', edges) }
  }, [layout, value])
  return (
    // a scrolling strip whose options are all disabled has no focusable child: the strip itself takes the
    // focus so a keyboard user can still scroll it (axe scrollable-region-focusable, W8)
    <div ref={box} className={cx('segc', layout === 'fit' && 'fit', layout === 'scroll' && 'scroll', className)} role="group" aria-label={label} tabIndex={layout === 'scroll' && !links && options.every((o) => o.disabled) ? 0 : undefined}>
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
