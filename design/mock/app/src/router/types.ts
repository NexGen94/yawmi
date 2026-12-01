import type { ComponentType } from 'react'
import type { IconName } from '@/data/mock'

/** Which item of the navigation is active on a page. The phone tab follows from it:
 *  home → الرئيسية · day, calendar → اليوم · habits/tasks/goals/review → التقدّم · focus/breath/meditate → الجلسات.
 *  (features round: 'tasks' N3 and 'meditate' N6) */
export type NavKey = 'home' | 'day' | 'calendar' | 'focus' | 'breath' | 'meditate' | 'habits' | 'tasks' | 'goals' | 'review' | 'ask' | 'settings' | null

/** The page groups of Phase 5 (one folder each under src/pages/). */
export type PageGroup = 'home' | 'day' | 'calendar' | 'habits' | 'tasks' | 'goals' | 'sessions' | 'review-ask-settings'

export interface PageProps {
  /** The `:name` parts of the path: `habits/:code` on `#habits/read-20` gives { code: 'read-20' }. */
  params: Record<string, string>
  /** The part after `?` inside the hash: `#goals?view=table` gives { view: 'table' }. */
  query: Record<string, string>
  /** Replace the query of the current page (keeps the path): setQuery({ view: 'tree' }). */
  setQuery: (q: Record<string, string | undefined>) => void
}

export interface PageDef {
  /** Unique id, also the default path: 'habits', 'habits/detail'. */
  id: string
  /** Hash path pattern without '#': 'habits', 'habits/:code', 'day/morning'. Static segments win
   *  over params when two patterns match. */
  path: string
  /** Arabic page title: the document title, and the label in the screen index. */
  title: string
  group: PageGroup
  /** The navigation item this page belongs to (active state in tabs, rail and side panel). */
  nav: NavKey
  component: ComponentType<PageProps>
  /** 'full' (default) the whole shell · 'bare' name and connection only (pairing) ·
   *  'immersive' no tab bar, rail or side panel (a running session owns the screen). */
  chrome?: 'full' | 'bare' | 'immersive'
  /** The aurora behind the header: follows the time of day by default; 'breath' for the breath pages. */
  aurora?: 'time' | 'breath' | 'none'
  /** Hide the «اسأل» capsule/round button on this page (the ask page itself). */
  hideAsk?: boolean
  /** Entries in the screen index (#index). Default: one entry, the page itself. */
  index?: { label: string; to: string; note?: string }[]
  /** Order in the index within its group (lower first). */
  order?: number
}

export interface NavItem {
  key: Exclude<NavKey, null>
  label: string
  icon: IconName
  to: string
  /** keyboard shortcut shown beside the item on desktop (G H …) */
  kbd?: string
}
