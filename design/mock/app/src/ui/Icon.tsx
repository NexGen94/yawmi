/* The icon set of «بلّور الليل»: 24-grid line icons, 1.8 stroke, round caps (from d.html), plus the
   few the pages need that the board did not draw, in the same hand. Media icons are never mirrored;
   «back» points right (RTL), «chev» points left (forward). */
import type { SVGProps } from 'react'
import type { IconName } from '@/data/mock'

const P: Record<IconName, React.ReactNode> = {
  home: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>,
  moon: <path d="M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z" />,
  chart: <path d="M5 20v-6M10 20V9M15 20v-8M20 20V5" />,
  wind: <path d="M3 9h11a3 3 0 1 0-3-3M3 15h14a3 3 0 1 1-3 3M3 12h7" />,
  timer: <><circle cx="12" cy="13.5" r="7" /><path d="M12 13.5V10M10 3h4M18 7l1.2-1.2" /></>,
  chat: <><path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9.5A1.5 1.5 0 0 1 19 17h-8.5L6 20.5V17H5a1.5 1.5 0 0 1-1.5-1.5V6A1.5 1.5 0 0 1 5 4.5z" /><path d="M8.5 10.8h.01M12 10.8h.01M15.5 10.8h.01" strokeWidth={2.6} /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  chev: <path d="M14.5 6 8.5 12l6 6" />,
  back: <path d="M9.5 6l6 6-6 6" />,
  down: <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />,
  share: <path d="M12 3.5v11M8 7.5l4-4 4 4M5.5 12v6.5a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V12" />,
  x: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></>,
  gear: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4.2l2.8 1.8" /></>,
  dash: <path d="M7 12h10" />,
  play: <path d="M8 6.5v11l9.5-5.5z" />,
  pause: <path d="M9 6.5v11M15 6.5v11" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" />,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><path d="M12 12h.01" strokeWidth={3} /></>,
  cal: <><rect x="4" y="5.5" width="16" height="14.5" rx="3" /><path d="M4 10h16M9 3.5v4M15 3.5v4" /></>,
  pulse: <path d="M3 12h4l2.2-5 4.2 10 2.2-5H21" />,
  layers: <path d="M4 8h16M4 12.5h10M4 17h6" />,
  smile: <><circle cx="12" cy="12" r="8.5" /><path d="M8.8 14.2c1.8 1.8 4.6 1.8 6.4 0M9.3 10h.01M14.7 10h.01" strokeWidth={2} /></>,
  flame: <path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9-1 2-2 3-3.5 3.5C9 10 8.5 9 9 7c-2 1.5-3 4.5-3 8a6 6 0 0 0 6 6z" />,
  cloud: <path d="M7.5 18.5h9a4 4 0 0 0 .5-8 5.5 5.5 0 0 0-10.6 1.5A3.3 3.3 0 0 0 7.5 18.5z" />,
  'cloud-off': <><path d="M7.5 18.5h9a4 4 0 0 0 1.6-.3M19.8 15.8a4 4 0 0 0-2.8-5.3 5.5 5.5 0 0 0-7.6-4.3M7 9a5.4 5.4 0 0 0-.6 3 3.3 3.3 0 0 0 1.1 6.5" /><path d="M4 4l16 16" /></>,
  drop: <path d="M12 3.5c3 4 6 7.2 6 10.5a6 6 0 0 1-12 0c0-3.3 3-6.5 6-10.5z" />,
  book: <path d="M3.5 5.5c2.8-1 5.8-1 8.5.7 2.7-1.7 5.7-1.7 8.5-.7v13c-2.8-1-5.8-1-8.5.7-2.7-1.7-5.7-1.7-8.5-.7zM12 6.2v13" />,
  lang: <path d="M3.5 5h11v8H8.5l-3.5 3v-3H3.5zM17.5 9.5h3v8.5H19v2.5l-3-2.5h-4.5v-2" />,
  pen: <path d="M4 20h4.2L19 9.2 14.8 5 4 15.8zM12.8 7l4.2 4.2" />,
  walk: <><circle cx="13.5" cy="4.5" r="1.8" /><path d="M10.5 21l2-6-2.8-2.6 1.2-4.4 3 3 3.1 1M9.7 12.4 7.5 16" /></>,
  lotus: <path d="M12 19.5c-4.2 0-7.2-2.3-8.2-5.3 3 0 5 1 6.2 2.3-1-3 0-7 2-10 2 3 3 7 2 10 1.2-1.3 3.2-2.3 6.2-2.3-1 3-4 5.3-8.2 5.3z" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  head: <><path d="M6 20v-3.2A7 7 0 1 1 18 13l1.5 2.5H18V18a2 2 0 0 1-2 2h-2" /><path d="M10 9.5a2 2 0 1 1 3 1.7c-.6.4-1 .9-1 1.6" /></>,
  star: <path d="M12 4l2.4 5 5.4.7-4 3.7 1 5.4L12 16.2 7.2 18.8l1-5.4-4-3.7 5.4-.7z" />,
  edit: <><path d="M4 20h4.2L19 9.2 14.8 5 4 15.8z" /><path d="M13 20h7" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.3-4.3" /></>,
  refresh: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v3.8h-3.8" />,
  alert: <><path d="M12 4 21 19.5H3z" /><path d="M12 10v4.5M12 17h.01" /></>,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  list: <path d="M9 7h11M9 12h11M9 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" />,
  tree: <path d="M6 4.5v15M6 9h6M6 15h6M12 6.5h7v5h-7zM12 12.5h7v5h-7z" />,
  flag: <path d="M5 21V4.5M5 4.5h11l-2 4 2 4H5" />,
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4" />,
  /** the bell crossed out, like cloud-off (the meditation sound off) */
  'bell-off': <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5h4" /><path d="M4 4l16 16" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="M11 12l8-8M16 7l2.5 2.5M14 9l2 2" /></>,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2.5" /><path d="M11 17.5h2" /></>,
  sparkle: <path d="M12 4c.6 3.8 2.2 5.4 6 6-3.8.6-5.4 2.2-6 6-.6-3.8-2.2-5.4-6-6 3.8-.6 5.4-2.2 6-6zM18.5 15.5c.3 1.6 1 2.3 2.5 2.5-1.5.3-2.2 1-2.5 2.5-.3-1.5-1-2.2-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z" />,
  send: <path d="M20 4 9.5 14.5M20 4l-6.5 16-4-5.5L4 10.5z" />,
  undo: <path d="M15 8.5H8.5a5 5 0 0 0 0 10H16M15 8.5l-3.5-3.5M15 8.5 11.5 12" />,
  leaf: <path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14zM5 19c3-4 6-6 9-7.5" />,
  bolt: <path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />,
  heart: <path d="M12 19.5s-7.5-4.4-7.5-10a4.2 4.2 0 0 1 7.5-2.6A4.2 4.2 0 0 1 19.5 9.5c0 5.6-7.5 10-7.5 10z" />,
  user: <><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
  grid: <path d="M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z" />,
  /* features round (2026-11-15) */
  // meditation (R13): a figure seated cross-legged, hands resting on the knees; replaces the lotus
  seated: <><circle cx="12" cy="4.8" r="2" /><path d="M9.2 13.6V10.4a2.8 2.8 0 0 1 5.6 0v3.2M9.2 10.8 6.6 15.4M14.8 10.8l2.6 4.6M3.6 18.3c2.6-1.4 5.4-2.1 8.4-2.1s5.8.7 8.4 2.1M5.8 20.2h12.4" /></>,
  // one-time tasks: a short checklist (the habits tab keeps «check», the plain list keeps «list»)
  tasks: <path d="M4 6.5 5.6 8 8.5 5M4 12.5 5.6 14l2.9-3M4 18.5 5.6 20l2.9-3M11.5 6.5H20M11.5 12.5H20M11.5 18.5H20" />,
  // «فك الربط»: the link crossed out, the way «cloud-off» crosses the cloud
  unlink: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /><path d="M4 4l16 16" /></>,
  // a push pin: «أعمل عليه الآن»
  pin: <path d="M9 3.5h6M10 3.5v5.2L7 12.8h10l-3-4.1V3.5M12 12.8v7.7" />,
  // a note: a sheet with a folded corner and two lines
  note: <><path d="M6 3.5h8.5L19 8v11.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z" /><path d="M14 3.5V8h5M8.5 12.5h7M8.5 16h4.5" /></>,
}

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName
  /** xs 14 · s 18 · m 22 (default) · l 26 */
  size?: 'xs' | 's' | 'm' | 'l'
}

/** Decorative by default (aria-hidden). Give the button around it an aria-label. */
export function Icon({ name, size = 'm', className, ...rest }: IconProps) {
  const cls = ['ico', size === 'm' ? '' : size, className].filter(Boolean).join(' ')
  return (
    <svg viewBox="0 0 24 24" className={cls} aria-hidden="true" focusable="false" {...rest}>
      {P[name]}
    </svg>
  )
}

/** The brand mark: an open ring in mint (d.html «mark»). */
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="12" fill="none" style={{ stroke: 'var(--surface-3)' }} strokeWidth="5" />
      <path d="M16 4a12 12 0 1 0 12 12" fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth="5" strokeLinecap="round" />
    </svg>
  )
}
