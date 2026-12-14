// The home page layout, kept on this device: which cards show, in what order, and how dense the page is.
// One value under the key 'home-layout' in the database of the person in force (`kv`), so another person
// on the same browser starts from the default. It follows the digits setting (settings/digits.ts): the
// scope is read when the work starts, and an answer that comes back after the person changed is dropped.
// The cards and their order follow the person across devices (V2-P8, settings/synced.ts); the density is
// this device's own. A newer layout from the server is kept here, and an open page draws it at once.

import { kvGet, kvSetFor, type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { keepChange, keepCopy, onServerValue, readStamp, stampOf } from '../settings/synced';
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
async function readLayout(): Promise<HomeLayout> {
  try {
    return normaliseLayout(await kvGet<unknown>(LAYOUT_KEY));
  } catch {
    return defaultLayout();
  }
}

/** The layout the page reads and draws, for the person in force (null: none read yet). A save whose cards
 *  are the ones the page drew changed the density alone. */
let shown: HomeLayout | null = null;
/** What this device keeps now, as this module last wrote or read it (null: not known yet). Held in memory so
 *  that quick saves and a layout taken from the server follow one another in the order they happened, not in
 *  the order their writes land. */
let kept: HomeLayout | null = null;
/** The moment of the layout kept, as read or taken from the server (null: none known). A change made after
 *  it is stamped after it, even when it is ahead of this device's clock. */
let keptAt: string | null = null;

/** The later of two moments; null when neither is known. */
const later = (a: string | null, b: string | null): string | null => (a === null ? b : b === null || Date.parse(a) >= Date.parse(b) ? a : b);

/** A layout taken from the server whose write has not landed yet: a page that opens meanwhile draws it. */
let taken: HomeLayout | null = null;

/** The layout kept on this device, whole, as the page draws it. Missing or unreadable: the default. */
export async function loadLayout(): Promise<HomeLayout> {
  const ticket = scopeTicket();
  const [read, at] = await Promise.all([readLayout(), readStamp(LAYOUT_KEY)]);
  if (!ticketHolds(ticket)) return read;
  const layout = taken ?? read;
  kept ??= layout;
  keptAt = later(keptAt, at);
  shown = layout;
  return layout;
}

const pages = new Set<(layout: HomeLayout) => void>();
/** An open page's way to draw a layout taken from the server; returns the way to stop. */
export function onLayoutTaken(draw: (layout: HomeLayout) => void): () => void {
  pages.add(draw);
  return () => {
    pages.delete(draw);
  };
}

/** The moment of the last change made on this page, for the person in force: a server layout read before
 *  it was kept is older and is not taken. */
let changedAt: string | null = null;
onPersonChange(() => {
  changedAt = null;
  shown = null;
  kept = null;
  keptAt = null;
  taken = null;
});

const sameCards = (a: HomeLayout, b: HomeLayout): boolean =>
  a.order.join() === b.order.join() && a.hidden.join() === b.hidden.join();

/** Keeps `layout` on this device, in the scope it was taken in, and sends the cards to the person's other
 *  devices when the person changed them. Cards the same as the page drew mean the density alone changed:
 *  it is this device's, kept over the cards kept now (a newer layout from another device may have been
 *  taken since the page drew), and nothing is sent. Never throws. */
export function saveLayout(layout: HomeLayout): void {
  const ticket = scopeTicket();
  if (!ticketHolds(ticket)) return;
  const whole = normaliseLayout(layout);
  const drawn = shown;
  shown = whole;
  if (drawn !== null && kept !== null) {
    keepSaved(drawn, kept, whole, ticket);
    return;
  }
  // nothing drawn or known yet: what the device keeps is read first
  void readLayout().then((before) => {
    if (!ticketHolds(ticket)) return;
    const base = kept ?? before;
    keepSaved(drawn ?? base, base, whole, ticket);
  });
}

/** `whole` saved over `drawn` (what the page showed), `base` being what the device keeps now. */
function keepSaved(drawn: HomeLayout, base: HomeLayout, whole: HomeLayout, ticket: ScopeTicket): void {
  if (sameCards(drawn, whole)) {
    kept = { ...base, compact: whole.compact };
    void kvSetFor(LAYOUT_KEY, kept, ticket).catch(() => undefined);
    return;
  }
  kept = whole;
  changedAt = stampOf(later(changedAt, keptAt));
  keepChange(LAYOUT_KEY, 'home_layout', whole, { order: whole.order, hidden: whole.hidden }, changedAt, ticket);
}

// A newer layout from the server: kept with its moment, the density of this device kept as it is.
onServerValue('home_layout', {
  async newest() {
    const ticket = scopeTicket();
    const [mine, at] = await Promise.all([readLayout(), readStamp(LAYOUT_KEY)]);
    if (!ticketHolds(ticket)) return at;
    kept ??= mine;
    keptAt = later(keptAt, at);
    return later(changedAt, keptAt);
  },
  take(value, at, ticket) {
    const server = value as { order: unknown; hidden: unknown };
    const layout = normaliseLayout({ order: server.order, hidden: server.hidden, compact: (kept ?? defaultLayout()).compact });
    kept = layout;
    keptAt = at;
    taken = layout;
    void keepCopy(LAYOUT_KEY, layout, at, ticket).then(() => {
      if (taken === layout) taken = null;
    });
    // an open page draws it, so the next change builds on it; with none open, what was drawn stays as it was
    if (pages.size === 0) return;
    shown = layout;
    for (const draw of [...pages]) draw(layout);
  },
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
