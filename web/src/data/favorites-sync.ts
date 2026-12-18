// The pages' part of the favorites (data/favorites.ts): a page that lists every goal, habit or task drops the
// favorites of that kind that are gone and follows a rename, and a star on screen follows its item's title. Apart
// from data/favorites.ts, which the side panel of the first load reads, so that only the lazy pages carry it
// (the first-load budget, tests/chunks.test.ts).

import { useEffect } from 'preact/hooks';

import { amendFavorites, type Favorite, type FavKind, same } from './favorites';

/**
 * A page that holds all the items of one kind tells what is still there: `live(ref)` is the item's title
 * now, or undefined when it no longer exists or is done or archived. Favorites of that kind that are not
 * live are dropped, and a title that changed is stored anew. A blank live title keeps the stored one.
 */
export function syncFavorites(kind: FavKind, live: (ref: string) => string | undefined): void {
  amendFavorites((list) => {
    let changed = false;
    const next: Favorite[] = [];
    for (const f of list) {
      if (f.kind !== kind) {
        next.push(f);
        continue;
      }
      const title = live(f.ref);
      if (title === undefined) {
        changed = true;
        continue;
      }
      if (title !== '' && title !== f.title) {
        changed = true;
        next.push({ ...f, title });
        continue;
      }
      next.push(f);
    }
    return changed ? next : null;
  });
}

/** A star on screen knows its item's title: the stored one follows a rename. Never adds a favorite. */
export function refreshFavoriteTitle(kind: FavKind, ref: string, title: string): void {
  if (title === '') return;
  amendFavorites((list) => {
    if (!list.some((f) => same(f, kind, ref) && f.title !== title)) return null;
    return list.map((f) => (same(f, kind, ref) ? { ...f, title } : f));
  });
}

/** `syncFavorites` for a page: runs when the page's items change, and not while they are not all known
 *  (`live` null: still loading, a saved copy, or an error). */
export function useSyncFavorites(kind: FavKind, live: ((ref: string) => string | undefined) | null): void {
  useEffect(() => {
    if (live !== null) syncFavorites(kind, live);
  }, [kind, live]);
}
