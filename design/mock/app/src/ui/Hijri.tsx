/* The Hijri date beside a Gregorian one (م15). `year` adds the year (a header, a long line); `bare`
   drops the surrounding «·» so a caller can place it itself. Renders nothing when the one switch
   («إظهار الهجري بجانب الميلادي») is off. Muted, never smaller than 12px (the page's rule). */
import { hijriLong, hijriShort, useShowHijri } from '@/lib/hijri'
import { cx } from './primitives'

export function Hijri({ iso, year, className, sep = true }: { iso: string; year?: boolean; className?: string; sep?: boolean }) {
  const on = useShowHijri()
  if (!on) return null
  return (
    <span className={cx('hj', className)} lang="ar">
      {sep && <span aria-hidden="true"> · </span>}
      {sep && <span className="sr">، الموافق </span>}
      <bdi>{year ? hijriLong(iso) : hijriShort(iso)}</bdi>
    </span>
  )
}
