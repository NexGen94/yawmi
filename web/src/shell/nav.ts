// The navigation of the shell (D-106, W9), one source for the side panel, the rail, the bottom bar and
// the phone's section switch. Each link carries its route pattern, its icon and the tab it belongs to,
// so nothing is listed twice. Only routes that exist (app.tsx); a later page adds ONE line here (a link
// in its group). /pair stays off the menu.

import type { Favorite, FavKind } from '../data/favorites';
import { keysFor } from '../lib/shortcuts';

/** The four tabs of the bottom bar. */
export type TabKey = 'home' | 'day' | 'progress' | 'sessions';

export interface NavLink {
  readonly label: string;
  readonly href: string;
  /** One outline icon on a 24-unit grid (stroke set in layout.css). */
  readonly icon: string;
  /** The paths this item owns: known routes only, so a not-found path matches none. */
  readonly match: RegExp;
  /** The bottom-bar tab the page belongs to; none for «سؤال» and the settings. */
  readonly tab: TabKey | null;
  /** The keys of its `G …` shortcut, if it has one (taken from lib/shortcuts.ts). */
  readonly kbd?: readonly string[];
}

export interface NavGroup {
  readonly id: 'today' | 'sessions' | 'progress';
  /** The heading of the group in the side panel. */
  readonly label: string;
  readonly items: readonly NavLink[];
}

const link = (label: string, href: string, icon: string, match: RegExp, tab: TabKey | null): NavLink => ({
  label,
  href,
  icon,
  match,
  tab,
  kbd: keysFor(href),
});

const HOME = link('الرئيسية', '/', 'M4.5 10.5 12 4l7.5 6.5V20h-5v-5.5h-5V20h-5z', /^\/$/, 'home');
const DAY = link(
  'اليوم',
  '/day',
  'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7zM12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6',
  /^\/day(?:\/(?:morning|evening))?$/,
  'day',
);
// «هذا الأسبوع» (D-158 م3): a strip of days, between the day and the month
const WEEK = link('هذا الأسبوع', '/week', 'M3.5 7h17v10h-17zM7.75 7v10M12 7v10M16.25 7v10', /^\/week$/, 'day');
const CALENDAR = link(
  'التقويم',
  '/calendar',
  'M4.5 6.5h15v13h-15zM4.5 10.5h15M8.5 4v4M15.5 4v4',
  /^\/calendar$/,
  'day',
);
const FOCUS = link('التركيز', '/focus', 'M12 7a6.75 6.75 0 1 0 0 13.5A6.75 6.75 0 1 0 12 7zM12 10.5v3.5l2.25 1.5M10 3.5h4', /^\/focus$/, 'sessions');
const BREATH = link('التنفّس', '/breath', 'M3.5 9.5H14a2.75 2.75 0 1 0-2.75-2.75M3.5 14.5H17a2.75 2.75 0 1 1-2.75 2.75', /^\/breath$/, 'sessions');
const MEDITATE = link(
  'التأمل',
  '/meditate',
  'M12 4a2 2 0 1 0 0 4a2 2 0 1 0 0-4zM12 9.5v4.25M7 19.5l5-5.75l5 5.75zM8.5 12.5l3.5 1.25l3.5-1.25',
  /^\/meditate(?:\/session)?$/,
  'sessions',
);
const HABITS = link(
  'العادات',
  '/habits',
  'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM8.5 12.3l2.4 2.4 4.6-4.9',
  /^\/habits(?:\/[^/]+(?:\/edit)?)?$/,
  'progress',
);
const TASKS = link(
  'المهام',
  '/tasks',
  'M4.5 5.5h4v4h-4zM4.5 14.5h4v4h-4zM12 7.5h7.5M12 16.5h7.5',
  /^\/tasks$/,
  'progress',
);
const GOALS = link(
  'الأهداف',
  '/goals',
  'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 11.25a.75.75 0 1 0 0 1.5a.75.75 0 1 0 0-1.5z',
  // the mission page is the goals' own: «الأهداف» stays marked while it is open
  /^\/(?:goals(?:\/[^/]+)?|mission)$/,
  'progress',
);
const REVIEW = link('المراجعة', '/review', 'M5 20v-8M12 20V5M19 20v-6', /^\/review$/, 'progress');

export const ASK: NavLink = link('سؤال', '/ask', 'M5 5.5h14v10h-8.5L6 19.5v-4H5zM9 9.5h6M9 12h3.5', /^\/ask$/, null);
export const SETTINGS: NavLink = link('الإعدادات', '/settings', 'M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M15 5.5v4M9 14.5v4', /^\/settings$/, null);

/** The groups of the side panel and the rail: «يومي», «الجلسات», «التقدّم». */
export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'today', label: 'يومي', items: [HOME, DAY, WEEK, CALENDAR] },
  { id: 'sessions', label: 'الجلسات', items: [FOCUS, BREATH, MEDITATE] },
  { id: 'progress', label: 'التقدّم', items: [HABITS, TASKS, GOALS, REVIEW] },
];

/** The foot of the side panel and the rail: «سؤال», then (buttons drawn by the shell) «الاختصارات», then the settings. */
export const FOOT = { ask: ASK, settings: SETTINGS } as const;

/** The icons of the shell's own actions. */
export const ICONS = {
  plus: 'M12 5v14M5 12h14',
  shortcuts: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  /** The «التقدّم» tab shows the bars of the review. */
  progress: REVIEW.icon,
  sessions: FOCUS.icon,
} as const;

/** The icon of a favorite, the one of the page it leads to. */
export const FAVORITE_ICONS: Record<FavKind, string> = { goal: GOALS.icon, habit: HABITS.icon, task: TASKS.icon };

/** Where a favorite leads: its own page, or the tasks with that task opened (a task has no page of its own). */
export function favoriteHref(f: Favorite): string {
  const ref = encodeURIComponent(f.ref);
  if (f.kind === 'goal') return `/goals/${ref}`;
  if (f.kind === 'habit') return `/habits/${ref}`;
  return `/tasks?task=${ref}`;
}

/** Whether the page open is the favorite's: a goal's and a habit's own page. A task is no page. */
export function favoriteActive(f: Favorite, path: string): boolean {
  return f.kind !== 'task' && clean(path) === favoriteHref(f);
}

export interface Tab {
  readonly key: TabKey;
  readonly label: string;
  readonly href: string;
  readonly icon: string;
}

/** The four tabs of the bottom bar; «التقدّم» leads to the habits, «الجلسات» to the focus. */
export const TABS: readonly Tab[] = [
  { key: 'home', label: 'الرئيسية', href: HOME.href, icon: HOME.icon },
  { key: 'day', label: 'اليوم', href: DAY.href, icon: DAY.icon },
  { key: 'progress', label: 'التقدّم', href: HABITS.href, icon: ICONS.progress },
  { key: 'sessions', label: 'الجلسات', href: FOCUS.href, icon: ICONS.sessions },
];

/** Every link, in reading order: the groups, then «سؤال» and the settings. */
export function navLinks(): NavLink[] {
  return [...NAV_GROUPS.flatMap((group) => group.items), ASK, SETTINGS];
}

const BY_HREF: ReadonlyMap<string, NavLink> = new Map(navLinks().map((l) => [l.href, l]));

export function navLink(href: string): NavLink | undefined {
  return BY_HREF.get(href);
}

const clean = (path: string): string => path.replace(/\/+$/g, '') || '/';

/** Whether the item owns the path: only known routes under the item match; not-found paths match none. */
export function isActive(href: string, path: string): boolean {
  return BY_HREF.get(href)?.match.test(clean(path)) ?? false;
}

/** The tab a path belongs to: «اليوم» on /day*, /week and /calendar, «التقدّم» on /habits*, /goals* and /review, «الجلسات»
 *  on /focus and /breath, «الرئيسية» on /; none on /ask, /settings and a path that is no page. */
export function tabOf(path: string): TabKey | null {
  const here = clean(path);
  return navLinks().find((l) => l.match.test(here))?.tab ?? null;
}

/** The phone's section switch: on a page of «اليوم», «التقدّم» or «الجلسات», the pages of that section.
 *  The day's is «اليوم · هذا الأسبوع · التقويم» (the week and the calendar have no tab of their own, so this
 *  is their way in on a phone);
 *  «الرئيسية» stays out of it, as in the approved mock. */
export function sectionOf(path: string): { readonly title: string; readonly items: readonly NavLink[] } | null {
  const tab = tabOf(path);
  const group = tab === 'day' ? 'today' : tab === 'progress' ? 'progress' : tab === 'sessions' ? 'sessions' : null;
  const found = NAV_GROUPS.find((g) => g.id === group);
  if (!found) return null;
  return { title: found.label, items: group === 'today' ? found.items.filter((l) => l.tab === 'day') : found.items };
}
