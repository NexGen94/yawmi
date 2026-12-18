// The home page layout, kept on this device: which cards show, in what order, and how dense the page is.
// One value under the key 'home-layout' in the database of the person in force (`kv`), so another person
// on the same browser starts from the default. It follows the digits setting (settings/digits.ts): the
// scope is read when the work starts, and an answer that comes back after the person changed is dropped.
// The cards and their order follow the person across devices (V2-P8, settings/synced.ts); the density is
// this device's own. A newer layout from the server is kept here, and an open page draws it at once.

import { kvGet, kvSetFor, mayAct, type ScopeTicket, scopeTicket, ticketHolds } from '../data/cache';
import { keepChange, keepCopy, onServerValue, readStamp, stampOf } from '../settings/synced';
import { onPersonChange } from '../sync/scope';

export type HomeCardId =
  /** The strip of indicators: tasks, habits, focus, mood, breathing and meditation. */
  | 'indicators'
  /** Today's tasks: late first (the late milestones of the goals with them), then those due today. */
  | 'tasks'
  /** The habits due today. */
  | 'habits'
  /** «مراجعة الأسبوع»: on the day of the weekly review only, while the review is on. */
  | 'review'
  /** «أُغلق اليوم»: one line once the day is closed, with the way to edit it. */
  | 'closed'
  /** «خطة اليوم»: the next appointment or timed task, then what follows it today. */
  | 'plan'
  /** «أهدافي الجارية»: the nearest four goals of the cycle. */
  | 'goals'
  /** «قيد الاستحقاق»: the late list whole (habits, milestones, goals). Off by default in v3: its milestones are in the
   *  tasks card and its habits in the habits card. */
  | 'late'
  /** «رسالتي ورؤيتي». */
  | 'mission'
  /** «إدخالات اليوم»: the morning and evening journals. */
  | 'entries'
  /** «المجالات». */
  | 'domains'
  /** «المفضلة من خطط التركيز»: the favourite focus plans. */
  | 'quick'
  /** «ملخص اليوم». */
  | 'summary';

export interface HomeLayout {
  /** Every card, once, top to bottom: the three core cards first, in their order. */
  order: HomeCardId[];
  /** The cards the person turned off. Never a core card. */
  hidden: HomeCardId[];
  /** The denser page for a phone: fewer rows, smaller indicators. */
  compact: boolean;
}

/** The three cards the page is for (V3-04, the prototype): pinned at the top in this order, never hidden, never
 *  moved, so the first screen holds them whatever the person did below. */
export const CORE_CARDS: readonly HomeCardId[] = ['indicators', 'tasks', 'habits'];

/** Every card in the default order (HOME.md §5): the core three, the two that show only on their day, the plan and
 *  the goals, then the cards that start off. */
export const HOME_CARDS: readonly HomeCardId[] = [
  'indicators',
  'tasks',
  'habits',
  'review',
  'closed',
  'plan',
  'goals',
  'late',
  'mission',
  'quick',
  'entries',
  'summary',
  'domains',
];

/** Off until the person turns them on: what the day pages already say (the journals, the day summary), what the
 *  sessions already offer (the favourite plans), and the plan pages (the mission, the domains) — DUPES.md. Each one
 *  is still a switch in «تخصيص». */
const HIDDEN_BY_DEFAULT: readonly HomeCardId[] = ['late', 'mission', 'entries', 'domains', 'quick', 'summary'];

/** The cards v3 added: a stored layout that names none of them was kept by a page before v3. */
const V3_CARDS: readonly HomeCardId[] = ['review', 'closed', 'plan', 'goals'];

export const LAYOUT_KEY = 'home-layout';

export const isCore = (id: HomeCardId): boolean => CORE_CARDS.includes(id);

export function defaultLayout(): HomeLayout {
  return { order: [...HOME_CARDS], hidden: [...HIDDEN_BY_DEFAULT], compact: false };
}

const known = (value: unknown): value is HomeCardId => typeof value === 'string' && (HOME_CARDS as readonly string[]).includes(value);

/**
 * A stored value read as a layout that is always whole: the core cards first in their order, unknown ids dropped, a
 * card named twice kept once, a card missing from the order added at its default place (right after the card that
 * comes before it by default), core cards never hidden, and anything that is not a boolean read as «false». A layout
 * kept before v3 (it names none of the v3 cards) turns «قيد الاستحقاق» off, as the v3 default does: its milestones
 * are now in the tasks card. A value that is not an object is the default.
 */
export function normaliseLayout(raw: unknown): HomeLayout {
  if (typeof raw !== 'object' || raw === null) return defaultLayout();
  const value = raw as { order?: unknown; hidden?: unknown; compact?: unknown };
  const order: HomeCardId[] = [...CORE_CARDS];
  for (const id of Array.isArray(value.order) ? value.order : []) if (known(id) && !order.includes(id)) order.push(id);
  // a card the stored order does not know (added since) comes in after the card before it in the default order
  HOME_CARDS.forEach((id, index) => {
    if (order.includes(id)) return;
    const before = HOME_CARDS.slice(0, index).reverse().find((prev) => order.includes(prev));
    order.splice(before === undefined ? CORE_CARDS.length : order.indexOf(before) + 1, 0, id);
  });
  const hidden: HomeCardId[] = [];
  const stored = Array.isArray(value.hidden) ? value.hidden : null;
  if (stored === null) hidden.push(...HIDDEN_BY_DEFAULT);
  else for (const id of stored) if (known(id) && !isCore(id) && !hidden.includes(id)) hidden.push(id);
  const named = Array.isArray(value.order) ? (value.order as unknown[]) : [];
  const beforeV3 = named.length > 0 && !V3_CARDS.some((id) => named.includes(id));
  if (stored !== null && beforeV3 && !hidden.includes('late')) hidden.push('late');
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
  // a page held for the person another tab signed in keeps nothing of its own person's layout (the ticket is theirs)
  if (!mayAct() || !ticketHolds(ticket)) return;
  const whole = normaliseLayout(layout);
  const drawn = shown;
  shown = whole;
  if (drawn !== null && kept !== null) {
    track(keepSaved(drawn, kept, whole, ticket));
    return;
  }
  // nothing drawn or known yet: what the device keeps is read first
  track(
    readLayout().then((before) => {
      if (!ticketHolds(ticket)) return;
      const base = kept ?? before;
      return keepSaved(drawn ?? base, base, whole, ticket);
    }),
  );
}

/** The saves of this page not yet on the device. */
let saving: Promise<void> = Promise.resolve();
const track = (save: Promise<void>): void => {
  const settled = save.catch(() => undefined);
  saving = Promise.all([saving, settled]).then(() => undefined);
};

/** Settles once every layout saved so far is on the device (or failed to be), or after `ms` at most: the customize
 *  sheet closes then, so leaving the page right after cannot cut a change half kept. Never rejects. */
export function layoutSaved(ms = 1000): Promise<void> {
  return Promise.race([saving, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
}

/** `whole` saved over `drawn` (what the page showed), `base` being what the device keeps now. */
function keepSaved(drawn: HomeLayout, base: HomeLayout, whole: HomeLayout, ticket: ScopeTicket): Promise<void> {
  if (sameCards(drawn, whole)) {
    kept = { ...base, compact: whole.compact };
    return kvSetFor(LAYOUT_KEY, kept, ticket).then(
      () => undefined,
      () => undefined,
    );
  }
  kept = whole;
  changedAt = stampOf(later(changedAt, keptAt));
  return keepChange(LAYOUT_KEY, 'home_layout', whole, { order: whole.order, hidden: whole.hidden }, changedAt, ticket);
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

/** A card one place up (-1) or down (+1) in the order, and no further than the ends. A core card does not move, and
 *  no card passes above the core ones. */
export function moveCard(layout: HomeLayout, id: HomeCardId, step: -1 | 1): HomeLayout {
  if (isCore(id)) return layout;
  const from = layout.order.indexOf(id);
  const to = from + step;
  const first = layout.order.filter(isCore).length;
  if (from < 0 || to < first || to >= layout.order.length) return layout;
  const order = [...layout.order];
  order.splice(from, 1);
  order.splice(to, 0, id);
  return { ...layout, order };
}

/** A card taken from its place and put at `to` (a drag that ends on another row). Bounded like `moveCard`. */
export function placeCard(layout: HomeLayout, id: HomeCardId, to: number): HomeLayout {
  if (isCore(id)) return layout;
  const from = layout.order.indexOf(id);
  const first = layout.order.filter(isCore).length;
  const at = Math.min(Math.max(to, first), layout.order.length - 1);
  if (from < 0 || at === from) return layout;
  const order = [...layout.order];
  order.splice(from, 1);
  order.splice(at, 0, id);
  return { ...layout, order };
}

export const withCompact = (layout: HomeLayout, compact: boolean): HomeLayout => ({ ...layout, compact });
