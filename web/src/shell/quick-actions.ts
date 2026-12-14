// The quick-action rail (D-158 م1): up to eight emoji shortcuts to the places a person goes to start
// something. Which are shown, and in what order, is the person's, kept on this device the way the digits
// are (settings/digits.ts): the `kv` store of the person's own database under 'quick-rail', written for the
// scope the change was made in (`kvSetFor`), and back to the default on every change of person (SEC-5).
// A change goes to the person's other devices through the server (V2-P8, settings/synced.ts).
// The emoji is decoration (aria-hidden); every shortcut has a name and a tip.

import { kvGet, kvSetFor, scopeTicket } from '../data/cache';
import { syncedStore } from '../settings/synced';

export type QuickActionId = 'habit' | 'task' | 'calendar' | 'focus' | 'breath' | 'morning' | 'evening' | 'mood';

export const QUICK_ACTIONS: Record<QuickActionId, { emoji: string; label: string; href: string }> = {
  habit: { emoji: '🔁', label: 'عادة جديدة', href: '/habits/new' },
  task: { emoji: '✅', label: 'مهمة جديدة', href: '/tasks?new=1' },
  // the calendar has no add form of its own until the calendar grows one: a task due today
  calendar: { emoji: '📅', label: 'في التقويم', href: '/tasks?new=1&due=today' },
  focus: { emoji: '⏱️', label: 'جلسة تركيز', href: '/focus' },
  breath: { emoji: '🌬️', label: 'التنفّس', href: '/breath' },
  morning: { emoji: '🌅', label: 'الصباح', href: '/day/morning' },
  evening: { emoji: '🌙', label: 'المساء', href: '/day/evening' },
  // the quick log takes no mood yet: the evening page is where the mood is written
  mood: { emoji: '🙂', label: 'المزاج', href: '/day/evening' },
};

/** The five a new person sees, in this order; the others are known to the rail and hidden. */
export const DEFAULT_ORDER: QuickActionId[] = ['habit', 'task', 'calendar', 'focus', 'morning'];

/** The most the rail shows. */
export const MAX_VISIBLE = 8;

export interface RailPrefs {
  /** Every action, in the order of the rail. */
  order: QuickActionId[];
  /** The ones not shown. */
  hidden: QuickActionId[];
}

const KEY = 'quick-rail';
const IDS = Object.keys(QUICK_ACTIONS) as QuickActionId[];
const isId = (value: unknown): value is QuickActionId => typeof value === 'string' && (IDS as string[]).includes(value);

export function defaultRail(): RailPrefs {
  const rest = IDS.filter((id) => !DEFAULT_ORDER.includes(id));
  return { order: [...DEFAULT_ORDER, ...rest], hidden: rest };
}

/** The ones shown, in order. */
export function visibleActions(p: RailPrefs): QuickActionId[] {
  return p.order.filter((id) => !p.hidden.includes(id));
}

/** Whether one more may be shown. */
export function canShow(p: RailPrefs, max = MAX_VISIBLE): boolean {
  return visibleActions(p).length < max;
}

/** Any saved value made into a rail: only known ids, none twice, every action present, at most `max`
 *  shown (the later ones are hidden). Anything that is no rail is the default. */
export function normalizeRail(value: unknown, max = MAX_VISIBLE): RailPrefs {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const order: QuickActionId[] = [];
  for (const id of Array.isArray(raw.order) ? (raw.order as unknown[]) : []) if (isId(id) && !order.includes(id)) order.push(id);
  const fresh = order.length === 0;
  const hidden: QuickActionId[] = [];
  for (const id of Array.isArray(raw.hidden) ? (raw.hidden as unknown[]) : []) if (isId(id) && !hidden.includes(id)) hidden.push(id);
  if (fresh) return defaultRail();
  // an action the saved rail did not know comes back hidden, at the end
  for (const id of IDS) {
    if (!order.includes(id)) {
      order.push(id);
      hidden.push(id);
    }
  }
  let shown = 0;
  const trimmed: QuickActionId[] = [...hidden.filter((id) => order.includes(id))];
  for (const id of order) {
    if (trimmed.includes(id)) continue;
    shown += 1;
    if (shown > max) trimmed.push(id);
  }
  return { order, hidden: trimmed };
}

/** Shows or hides one; showing one more than `max` is refused (the rail is returned as it was). */
export function setShown(p: RailPrefs, id: QuickActionId, shown: boolean, max = MAX_VISIBLE): RailPrefs {
  const isShown = !p.hidden.includes(id);
  if (shown === isShown) return p;
  if (shown) return canShow(p, max) ? { order: p.order, hidden: p.hidden.filter((h) => h !== id) } : p;
  return { order: p.order, hidden: [...p.hidden, id] };
}

/** Moves one a step up or down the order; at an end it stays. */
export function move(p: RailPrefs, id: QuickActionId, to: 'up' | 'down'): RailPrefs {
  const at = p.order.indexOf(id);
  const next = to === 'up' ? at - 1 : at + 1;
  if (at < 0 || next < 0 || next >= p.order.length) return p;
  const order = [...p.order];
  [order[at], order[next]] = [order[next] as QuickActionId, order[at] as QuickActionId];
  return { order, hidden: p.hidden };
}

/** What this device keeps for the person in force; the default when nothing is kept. */
export async function loadRail(): Promise<RailPrefs> {
  const saved = await kvGet<unknown>(KEY).catch(() => undefined);
  return normalizeRail(saved);
}

/** Keeps the rail for the person in force, in the same step as the scope is read. */
export function saveRail(p: RailPrefs): void {
  const ticket = scopeTicket();
  void kvSetFor(KEY, p, ticket).catch(() => undefined);
}

// What is on screen is one person's, and follows them across devices (settings/synced.ts): the device
// copy at once, the server's when it is newer, back to the default on every change of person. The server
// keeps the shown actions in order; the hidden ones follow in the default order.
const store = syncedStore({
  kv: KEY,
  key: 'quick_rail',
  fallback: defaultRail,
  read: normalizeRail,
  fromServer: (shown: string[]): RailPrefs => {
    const order: QuickActionId[] = [];
    for (const id of shown) if (isId(id) && !order.includes(id) && order.length < MAX_VISIBLE) order.push(id);
    const hidden = IDS.filter((id) => !order.includes(id));
    return { order: [...order, ...hidden], hidden };
  },
  toServer: visibleActions,
});

/** The rail in force and a way to change it; the component draws again on every change. */
export function useRail(): { prefs: RailPrefs; update(next: RailPrefs): void } {
  return { prefs: store.use(), update: store.update };
}
