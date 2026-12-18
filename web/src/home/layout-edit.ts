// The edits of the customize sheet: a card hidden or shown, moved or placed, and the compact view. Apart from
// home/layout.ts, which the first load reads to draw the home page, because only the sheet edits (the first-load
// budget, tests/first-load-split.test.ts).

import { type HomeCardId, type HomeLayout, isCore } from './layout';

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
