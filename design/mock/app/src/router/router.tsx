/* Hash routing, nothing else: `#home`, `#habits/read-20`, `#goals?view=table`. No URL path and no
   location.search, so the single file works from disk and as an artifact supporting file.
   Every group registers its pages in src/pages/<group>/routes.tsx; this file finds them by glob,
   so no shared file needs editing when a page is added. */
import { useEffect, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react'
import type { NavItem, PageDef } from './types'

type RoutesModule = { routes?: PageDef[]; layers?: Partial<ShellLayers> }

/** Components a group can hand to the shell (the ask group fills `ask`). */
export interface ShellLayers {
  /** The body of «اسأل» in the sheet (phone) or the drawer (tablet, desk). */
  ask: React.ComponentType<{ onClose: () => void; mode: 'sheet' | 'drawer' }>
}

const modules = import.meta.glob<RoutesModule>('../pages/*/routes.tsx', { eager: true })

export const ROUTES: PageDef[] = Object.values(modules).flatMap((m) => m.routes ?? [])
export const LAYERS: Partial<ShellLayers> = Object.assign({}, ...Object.values(modules).map((m) => m.layers ?? {}))

{
  const seen = new Set<string>()
  for (const r of ROUTES) {
    if (seen.has(r.path)) console.warn(`[router] two pages share the path "${r.path}"`)
    seen.add(r.path)
  }
}

export interface Match {
  page: PageDef | null
  path: string
  params: Record<string, string>
  query: Record<string, string>
}

function readHash(): string {
  const h = typeof window === 'undefined' ? '' : decodeURIComponent(window.location.hash.replace(/^#\/?/, ''))
  return h || 'home'
}

function parse(hash: string): Match {
  const [pathPart, queryPart = ''] = hash.split('?')
  const path = pathPart.replace(/\/$/, '') || 'home'
  const query: Record<string, string> = {}
  for (const kv of queryPart.split('&').filter(Boolean)) {
    const [k, v = ''] = kv.split('=')
    query[k] = v
  }
  const segs = path.split('/')
  let best: { page: PageDef; params: Record<string, string>; score: number } | null = null
  for (const page of ROUTES) {
    const ps = page.path.split('/')
    if (ps.length !== segs.length) continue
    const params: Record<string, string> = {}
    let score = 0
    let ok = true
    ps.forEach((p, i) => {
      if (!ok) return
      if (p.startsWith(':')) params[p.slice(1)] = segs[i]
      else if (p === segs[i]) score += 2
      else ok = false
    })
    if (ok && (!best || score > best.score)) best = { page, params, score }
  }
  return { page: best?.page ?? null, path, params: best?.params ?? {}, query }
}

let current: Match = parse(readHash())
const listeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    current = parse(readHash())
    listeners.forEach((l) => l())
  })
}

export function useRoute(): Match {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
    () => current,
  )
}

/** Go to a hash route: navigate('habits/read-20'), navigate('goals?view=table'). Adds a history step. */
export function navigate(to: string) {
  const next = '#' + to.replace(/^#/, '')
  if (window.location.hash === next) return
  window.location.hash = next
}

/** Replace the query of the current route without a new history step. */
export function setQuery(q: Record<string, string | undefined>) {
  const merged = { ...current.query, ...q }
  const qs = Object.entries(merged)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const next = '#' + current.path + (qs ? `?${qs}` : '')
  history.replaceState(null, '', next)
  current = parse(readHash())
  listeners.forEach((l) => l())
}

export function hrefOf(to: string) {
  return '#' + to.replace(/^#/, '')
}

/** A link inside the app. `to` is a hash route without '#'. */
export function Link({ to, children, ...rest }: { to: string; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <a href={hrefOf(to)} {...rest}>
      {children}
    </a>
  )
}

/** The primary items in their order (02-ia §2.3), grouped as on the desktop side panel. The features
 *  round added «التأمل» (third in الجلسات) and «المهام» (between العادات and الأهداف, G T). */
export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'يومي',
    items: [
      { key: 'home', label: 'الرئيسية', icon: 'home', to: 'home', kbd: 'G H' },
      { key: 'day', label: 'اليوم', icon: 'sun', to: 'day', kbd: 'G D' },
      { key: 'calendar', label: 'التقويم', icon: 'cal', to: 'calendar', kbd: 'G C' },
    ],
  },
  {
    title: 'الجلسات',
    items: [
      { key: 'focus', label: 'التركيز', icon: 'timer', to: 'focus' },
      { key: 'breath', label: 'التنفّس', icon: 'wind', to: 'breath' },
      { key: 'meditate', label: 'التأمل', icon: 'seated', to: 'meditate' },
    ],
  },
  {
    title: 'التقدّم',
    items: [
      { key: 'habits', label: 'العادات', icon: 'check', to: 'habits', kbd: 'G A' },
      { key: 'tasks', label: 'المهام', icon: 'tasks', to: 'tasks', kbd: 'G T' },
      { key: 'goals', label: 'الأهداف', icon: 'target', to: 'goals', kbd: 'G O' },
      { key: 'review', label: 'المراجعة', icon: 'cal', to: 'review' },
    ],
  },
]

/** Keeps the document title in step with the page. */
export function useDocumentTitle(title: string | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · يومي` : 'يومي'
  }, [title])
}
