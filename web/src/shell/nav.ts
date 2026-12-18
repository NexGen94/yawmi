// The navigation of the shell (D-106, W9; the v3 shell D-171, D-172), one source for the side panel, the
// rail, the mobile tab bar, the section switch and the breadcrumbs. Each link carries its route pattern,
// its icon (a shape of ui/icons.ts) and the tab it belongs to, so nothing is listed twice. Only routes that
// exist (app.tsx); a later page adds ONE line here (a link in its group). /pair stays off the menu.
// There is no keyboard shortcut in the app (D-171): nothing here names a key.

import type { Favorite, FavKind } from '../data/favorites';
import type { IconShape } from '../ui/Icon';
import { chart, cal, compass, home, leaf, repeat, settings, sun, target, tasks, timer, week, wind } from '../ui/icons';

/** The four tabs of the mobile bar. */
export type TabKey = 'home' | 'day' | 'progress' | 'sessions';

export interface NavLink {
  readonly label: string;
  readonly href: string;
  readonly icon: IconShape;
  /** The paths this item owns: known routes only, so a not-found path matches none. */
  readonly match: RegExp;
  /** The mobile-bar tab the page belongs to; none for the settings. */
  readonly tab: TabKey | null;
}

export interface NavGroup {
  readonly id: 'today' | 'progress' | 'more';
  /** The heading of the group in the side panel; the last group has none on screen (`quiet`), only a name for
   *  assistive technology. */
  readonly label: string;
  readonly quiet?: boolean;
  readonly items: readonly NavLink[];
}

const link = (label: string, href: string, icon: IconShape, match: RegExp, tab: TabKey | null): NavLink => ({
  label,
  href,
  icon,
  match,
  tab,
});

const HOME = link('الرئيسية', '/', home, /^\/$/, 'home');
const DAY = link('اليوم', '/day', sun, /^\/day(?:\/(?:morning|evening|log))?$/, 'day');
// «هذا الأسبوع» (D-158 م3): a strip of days, between the day and the month
const WEEK = link('هذا الأسبوع', '/week', week, /^\/week$/, 'day');
const CALENDAR = link('التقويم', '/calendar', cal, /^\/calendar$/, 'day');
const TASKS = link('المهام', '/tasks', tasks, /^\/tasks$/, 'progress');
const HABITS = link('العادات', '/habits', repeat, /^\/habits(?:\/[^/]+(?:\/edit)?)?$/, 'progress');
const GOALS = link('الأهداف', '/goals', target, /^\/goals(?:\/[^/]+)?$/, 'progress');
const REVIEW = link('المراجعة', '/review', chart, /^\/review$/, 'progress');
// «الجلسات» (D-171 #13): focus, breath and meditation are ONE item. It opens the focus, and the section switch
// above those pages (SESSION_PAGES) moves between the three.
const SESSIONS = link('الجلسات', '/focus', timer, /^\/(?:focus|breath|meditate)(?:\/session)?$/, 'sessions');
const MISSION = link('رسالتي ورؤيتي', '/mission', compass, /^\/mission$/, 'progress');

export const SETTINGS: NavLink = link('الإعدادات', '/settings', settings, /^\/settings$/, null);

/** The pages inside «الجلسات», for the switch above them. */
export const SESSION_PAGES: readonly NavLink[] = [
  link('التركيز', '/focus', timer, /^\/focus(?:\/session)?$/, 'sessions'),
  link('التنفّس', '/breath', wind, /^\/breath(?:\/session)?$/, 'sessions'),
  link('التأمل', '/meditate', leaf, /^\/meditate(?:\/session)?$/, 'sessions'),
];

/** The groups of the side panel and the rail: «يومي», «التقدّم», and a last one with «الجلسات» and «رسالتي ورؤيتي». */
export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'today', label: 'يومي', items: [HOME, DAY, WEEK, CALENDAR] },
  { id: 'progress', label: 'التقدّم', items: [TASKS, HABITS, GOALS, REVIEW] },
  { id: 'more', label: 'المزيد', quiet: true, items: [SESSIONS, MISSION] },
];

/** The foot of the side panel and the rail: the settings, pinned at the bottom. */
export const FOOT = { settings: SETTINGS } as const;

/** The icon of a favorite, the one of the page it leads to. */
export const FAVORITE_ICONS: Record<FavKind, IconShape> = { goal: target, habit: repeat, task: tasks };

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
  readonly icon: IconShape;
}

/** The four tabs of the mobile bar; «التقدّم» leads to the habits, «الجلسات» to the focus. */
export const TABS: readonly Tab[] = [
  { key: 'home', label: 'الرئيسية', href: HOME.href, icon: home },
  { key: 'day', label: 'اليوم', href: DAY.href, icon: sun },
  { key: 'progress', label: 'التقدّم', href: HABITS.href, icon: chart },
  { key: 'sessions', label: 'الجلسات', href: SESSIONS.href, icon: timer },
];

/** Every link of the menu, in reading order: the groups, then the settings. */
export function navLinks(): NavLink[] {
  return [...NAV_GROUPS.flatMap((group) => group.items), SETTINGS];
}

const BY_HREF: ReadonlyMap<string, NavLink> = new Map([...navLinks(), ...SESSION_PAGES].map((l) => [l.href, l]));

export function navLink(href: string): NavLink | undefined {
  return BY_HREF.get(href);
}

const clean = (path: string): string => path.replace(/\/+$/g, '') || '/';

/** Whether the item owns the path: only known routes under the item match; not-found paths match none. */
export function isActive(href: string, path: string): boolean {
  return BY_HREF.get(href)?.match.test(clean(path)) ?? false;
}

/** The tab a path belongs to: «اليوم» on /day*, /week and /calendar, «التقدّم» on /tasks, /habits*, /goals*, /review and
 *  /mission, «الجلسات» on /focus, /breath and /meditate*, «الرئيسية» on /; none on /ask, /settings and a path that is no page. */
export function tabOf(path: string): TabKey | null {
  const here = clean(path);
  return navLinks().find((l) => l.match.test(here))?.tab ?? null;
}

/** The section switch above a page: on a page of «اليوم», «التقدّم» (a phone only) or «الجلسات» (every screen, since the
 *  three sessions are one item of the menu), the pages of that section. The day's is «اليوم · هذا الأسبوع · التقويم»
 *  (the week and the calendar have no tab of their own, so on a phone this is their way in); «الرئيسية» stays out of it. */
export function sectionOf(path: string): { readonly id: 'today' | 'progress' | 'sessions'; readonly title: string; readonly items: readonly NavLink[] } | null {
  const tab = tabOf(path);
  if (tab === 'sessions') return { id: 'sessions', title: 'الجلسات', items: SESSION_PAGES };
  const group = tab === 'day' ? 'today' : tab === 'progress' ? 'progress' : null;
  const found = NAV_GROUPS.find((g) => g.id === group);
  if (!found || group === null) return null;
  // the mission page is no part of the switch of «التقدّم»: it is its own item of the menu
  const items = found.items.filter((l) => (group === 'today' ? l.tab === 'day' : true));
  return { id: group, title: found.label, items };
}

export interface Crumb {
  readonly label: string;
  readonly href?: string;
}

const TITLES: readonly (readonly [RegExp, string, string | null])[] = [
  [/^\/$/, 'الرئيسية', null],
  [/^\/day$/, 'اليوم', null],
  [/^\/day\/morning$/, 'يومية الصباح', '/day'],
  [/^\/day\/evening$/, 'يومية المساء', '/day'],
  [/^\/day\/log$/, 'الحماس والامتنان', '/day'],
  [/^\/week$/, 'هذا الأسبوع', null],
  [/^\/calendar$/, 'التقويم', null],
  [/^\/tasks$/, 'المهام', null],
  [/^\/habits$/, 'العادات', null],
  [/^\/habits\/new$/, 'عادة جديدة', '/habits'],
  [/^\/habits\/first$/, 'العادة الأولى', '/habits'],
  [/^\/habits\/achievements$/, 'الإنجازات', '/habits'],
  [/^\/habits\/[^/]+\/edit$/, 'تعديل العادة', '/habits'],
  [/^\/habits\/[^/]+$/, 'العادة', '/habits'],
  [/^\/goals$/, 'الأهداف', null],
  [/^\/goals\/[^/]+$/, 'الهدف', '/goals'],
  [/^\/review$/, 'المراجعة', null],
  [/^\/focus(?:\/session)?$/, 'التركيز', '/focus'],
  [/^\/breath(?:\/session)?$/, 'التنفّس', '/focus'],
  [/^\/meditate(?:\/session)?$/, 'التأمل', '/focus'],
  [/^\/mission$/, 'رسالتي ورؤيتي', null],
  [/^\/ask$/, 'مساعد يومي', null],
  [/^\/settings$/, 'الإعدادات', null],
];

/** «يومي › the section › the page» above a page, from the route; an empty list for a path that is no page. The
 *  section is a link, the page itself is not. */
export function crumbsOf(path: string): Crumb[] {
  const here = clean(path);
  const found = TITLES.find(([re]) => re.test(here));
  if (found === undefined) return [];
  const [, title, parent] = found;
  const out: Crumb[] = [{ label: 'يومي', href: '/' }];
  if (parent !== null) {
    const owner = parent === '/focus' ? 'الجلسات' : (BY_HREF.get(parent)?.label ?? '');
    // a session page sits under «الجلسات»; its own title is the page
    if (here === '/focus') out.push({ label: 'الجلسات' });
    else out.push({ label: owner, href: parent });
  }
  if (here !== '/focus') out.push({ label: title });
  return out;
}
