/* The segmented control: one tool for every single choice between 2–5 views (الصباح والمساء،
   7 أيام و30 يوماً، عروض الأهداف، العادات والأهداف والمراجعة). The chosen option slides into place
   (Motion Primitives «animated-background»); it jumps under reduced motion. */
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
   *  (five goal views on a phone: no cut-off option) */
  layout?: 'fill' | 'fit' | 'wrap'
  className?: string
}

export function Segmented({ label, options, value, onChange, layout = 'fill', className }: SegmentedProps) {
  const links = options.some((o) => o.to)
  return (
    <div className={cx('segc', layout === 'fit' && 'fit', layout === 'wrap' && 'wrap', className)} role="group" aria-label={label}>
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
