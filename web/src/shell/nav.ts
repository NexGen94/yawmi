// The navigation of the «beach» shell (issue #71), one source for the sidebar, the rail, the bottom bar
// and the «المزيد» sheet. Each link carries its route pattern and its icon, so nothing is listed twice.
// Only routes that exist; a later page adds its own entry here. /pair stays off the menu.

export interface NavLink {
  readonly kind: 'link';
  readonly label: string;
  readonly href: string;
  /** One outline icon on a 24-unit grid (stroke set in layout.css). */
  readonly icon: string;
  /** The paths this item owns: known routes only, so a not-found path matches none. */
  readonly match: RegExp;
}

export interface NavParent {
  readonly kind: 'parent';
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly children: readonly NavLink[];
}

export type NavEntry = NavLink | NavParent;

export interface NavSection {
  readonly id: 'top' | 'paths' | 'end';
  /** A visible group heading, or none. */
  readonly label?: string;
  readonly items: readonly NavEntry[];
}

const link = (label: string, href: string, icon: string, match: RegExp): NavLink => ({ kind: 'link', label, href, icon, match });

const HOME = link('الرئيسية', '/', 'M4.5 10.5 12 4l7.5 6.5V20h-5v-5.5h-5V20h-5z', /^\/$/);
const DAY = link(
  'اليوم',
  '/day',
  'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7zM12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6',
  /^\/day(?:\/(?:morning|evening))?$/,
);
const GOALS = link(
  'الأهداف',
  '/goals',
  'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM12 11.25a.75.75 0 1 0 0 1.5a.75.75 0 1 0 0-1.5z',
  /^\/goals(?:\/[^/]+)?$/,
);
const HABITS = link(
  'العادات',
  '/habits',
  'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM8.5 12.3l2.4 2.4 4.6-4.9',
  /^\/habits(?:\/[^/]+(?:\/edit)?)?$/,
);
const FOCUS = link('التركيز', '/focus', 'M12 7a6.75 6.75 0 1 0 0 13.5A6.75 6.75 0 1 0 12 7zM12 10.5v3.5l2.25 1.5M10 3.5h4', /^\/focus$/);
const BREATH = link('التنفّس', '/breath', 'M3.5 9.5H14a2.75 2.75 0 1 0-2.75-2.75M3.5 14.5H17a2.75 2.75 0 1 1-2.75 2.75', /^\/breath$/);
const REVIEW = link('المراجعة', '/review', 'M5 20v-8M12 20V5M19 20v-6', /^\/review$/);
const ASK = link('سؤال', '/ask', 'M5 5.5h14v10h-8.5L6 19.5v-4H5zM9 9.5h6M9 12h3.5', /^\/ask$/);
const SETTINGS = link('الإعدادات', '/settings', 'M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M15 5.5v4M9 14.5v4', /^\/settings$/);

/** «الهدوء»: the sessions that calm, a collapsible parent of two. */
export const CALM: NavParent = {
  kind: 'parent',
  id: 'calm',
  label: 'الهدوء',
  icon: 'M3.5 9q4.25-3.5 8.5 0t8.5 0M3.5 15q4.25-3.5 8.5 0t8.5 0',
  children: [FOCUS, BREATH],
};

export const NAV: readonly NavSection[] = [
  { id: 'top', items: [HOME, DAY] },
  { id: 'paths', label: 'المسارات', items: [GOALS, HABITS, CALM] },
  { id: 'end', items: [REVIEW, ASK, SETTINGS] },
];

/** Every link, in reading order (children in their place). */
export function navLinks(): NavLink[] {
  return NAV.flatMap((section) => section.items.flatMap((item) => (item.kind === 'parent' ? item.children : [item])));
}

/** The four routes of the bottom bar under 900px; the fifth entry is «المزيد», which opens the rest. */
export const BAR: readonly string[] = [HOME.href, HABITS.href, GOALS.href, DAY.href];

const BY_HREF: ReadonlyMap<string, NavLink> = new Map(navLinks().map((l) => [l.href, l]));

export function navLink(href: string): NavLink | undefined {
  return BY_HREF.get(href);
}

/** Whether the item owns the path: only known routes under the item match; not-found paths match none. */
export function isActive(href: string, path: string): boolean {
  const clean = path.replace(/\/+$/g, '') || '/';
  return BY_HREF.get(href)?.match.test(clean) ?? false;
}

/** Whether one of the parent's children is the current page. */
export function holdsCurrent(parent: NavParent, path: string): boolean {
  return parent.children.some((child) => isActive(child.href, path));
}
