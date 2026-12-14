// The home page layout, kept on this device: which cards show, in what order, and how dense the page is.
// One value under the key 'home-layout' in the database of the person in force (`kv`), so another person
// on the same browser starts from the default. It follows the digits setting (settings/digits.ts): the
// scope is read when the work starts, and an answer that comes back after the person changed is dropped.
// The cards and their order follow the person across devices (V2-P8, settings/synced.ts); the density is
// this device's own. A newer layout from the server is kept here and shown when the page opens next.

import { kvGet, kvSetFor, type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { isNewer, keepChange, keepCopy, onServerValue, readStamp, stampOf } from '../settings/synced';
import { onPersonChange } from '../sync/scope';

export type HomeCardId =
  /** The strip of indicators: habits, focus, breath and meditation, mood, health. */
  | 'indicators'
  /** Today's tasks: late first, then those due today. */
  | 'tasks'
  /** The habits due today. */
  | 'habits'
  /** «قيد الاستحقاق»: late milestones, goal pace and habits. */
  | 'late'
  /** «رسالتي ورؤيتي». */
  | 'mission'
  /** «وصول سريع»: the favourite focus plans. */
  | 'quick'
  /** «إدخالات اليوم»: the morning and evening journals. */
  | 'entries'
  /** «المجالات». */
  | 'domains'
  /** «ملخص اليوم». */
  | 'summary';

export interface HomeLayout {
  /** Every card, once, top to bottom. */
  order: HomeCardId[];
  /** The cards the person turned off. Never a core card. */
  hidden: HomeCardId[];
  /** The denser page for a phone: fewer rows, smaller indicators. */
  compact: boolean;
}

/** The three cards the page is for. They can be moved, never hidden. */
export const CORE_CARDS: readonly HomeCardId[] = ['indicators', 'tasks', 'habits'];

/** Every card in the default order (the first screen holds the first three). */
export const HOME_CARDS: readonly HomeCardId[] = [
  'indicators',
  'tasks',
  'habits',
  'late',
  'mission',
  'quick',
  'entries',
  'summary',
  'domains',
];

/** Off until the person turns them on: what the day pages already say, what the indicators already show (the day
 *  summary), what the quick rail of the shell already offers (the favourite plans), or the plan pages (DUPES.md).
 *  Each one is still a switch in «تخصيص». */
const HIDDEN_BY_DEFAULT: readonly HomeCardId[] = ['entries', 'domains', 'summary', 'quick'];

export const LAYOUT_KEY = 'home-layout';

export const isCore = (id: HomeCardId): boolean => CORE_CARDS.includes(id);

export function defaultLayout(): HomeLayout {
  return { order: [...HOME_CARDS], hidden: [...HIDDEN_BY_DEFAULT], compact: false };
}

const known = (value: unknown): value is HomeCardId => typeof value === 'string' && (HOME_CARDS as readonly string[]).includes(value);

/**
 * A stored value read as a layout that is always whole: unknown ids dropped, a card named twice kept once,
 * a card missing from the order added at its default place, core cards never hidden, and anything that is not
 * a boolean read as «false». A value that is not an object is the default.
 */
export function normaliseLayout(raw: unknown): HomeLayout {
  if (typeof raw !== 'object' || raw === null) return defaultLayout();
  const value = raw as { order?: unknown; hidden?: unknown; compact?: unknown };
  const order: HomeCardId[] = [];
  for (const id of Array.isArray(value.order) ? value.order : []) if (known(id) && !order.includes(id)) order.push(id);
  // a card the stored order does not know (added since) comes in after the cards the person ordered
  for (const id of HOME_CARDS) if (!order.includes(id)) order.push(id);
  const hidden: HomeCardId[] = [];
  const stored = Array.isArray(value.hidden) ? value.hidden : null;
  if (stored === null) hidden.push(...HIDDEN_BY_DEFAULT);
  else for (const id of stored) if (known(id) && !isCore(id) && !hidden.includes(id)) hidden.push(id);
  return { order, hidden, compact: value.compact === true };
}

/** The layout kept on this device, whole. Missing or unreadable: the default. */
export async function loadLayout(): Promise<HomeLayout> {
  try {
    return normaliseLayout(await kvGet<unknown>(LAYOUT_KEY));
  } catch {
    return defaultLayout();
  }
}

/** The moment of the last change made on this page, for the person in force: a server layout read before
 *  it was kept is older and is not taken. */
let changedAt: string | null = null;
onPersonChange(() => {
  changedAt = null;
});

const sameCards = (a: HomeLayout, b: HomeLayout): boolean =>
  a.order.join() === b.order.join() && a.hidden.join() === b.hidden.join();

/** Keeps `layout` on this device, in the scope it was taken in, and sends the cards to the person's other
 *  devices when they changed. The density alone is this device's: kept, not sent, so a copy that has not
 *  taken a newer layout yet does not send its old cards as new. Never throws. */
export function saveLayout(layout: HomeLayout): void {
  const ticket = scopeTicket();
  if (!ticketHolds(ticket)) return;
  const whole = normaliseLayout(layout);
  void loadLayout().then((before) => {
    if (sameCards(before, whole)) {
      void kvSetFor(LAYOUT_KEY, whole, ticket).catch(() => undefined);
      return;
    }
    changedAt = stampOf(changedAt);
    keepChange(LAYOUT_KEY, 'home_layout', whole, { order: whole.order, hidden: whole.hidden }, changedAt, ticket);
  });
}

/** A newer layout from the server: kept with its moment, the density of this device kept as it is. */
async function adopt(entry: { value: unknown; updated_at: string }, ticket: ScopeTicket): Promise<void> {
  const [mine, at] = await Promise.all([loadLayout(), readStamp(LAYOUT_KEY)]);
  const newest = changedAt !== null && (at === null || changedAt > at) ? changedAt : at;
  if (!ticketHolds(ticket) || !isNewer(entry.updated_at, newest)) return;
  const server = entry.value as { order: unknown; hidden: unknown };
  const layout = normaliseLayout({ order: server.order, hidden: server.hidden, compact: mine.compact });
  keepCopy(LAYOUT_KEY, layout, entry.updated_at, ticket);
}
onServerValue('home_layout', (entry, ticket) => {
  void adopt(entry, ticket).catch(() => undefined);
});

/** A card turned off or on. A core card stays on. */
export function hideCard(layout: HomeLayout, id: HomeCardId, hide: boolean): HomeLayout {
  if (hide && isCore(id)) return layout;
  const rest = layout.hidden.filter((h) => h !== id);
  return { ...layout, hidden: hide ? [...rest, id] : rest };
}

/** A card one place up (-1) or down (+1) in the order, and no further than the ends. */
export function moveCard(layout: HomeLayout, id: HomeCardId, step: -1 | 1): HomeLayout {
  const from = layout.order.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= layout.order.length) return layout;
  const order = [...layout.order];
  order.splice(from, 1);
  order.splice(to, 0, id);
  return { ...layout, order };
}

export const withCompact = (layout: HomeLayout, compact: boolean): HomeLayout => ({ ...layout, compact });
