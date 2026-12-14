import { useEffect } from 'preact/hooks';

import { type FavKind, refreshFavoriteTitle, toggleFavorite, useFavorites } from '../data/favorites';

export interface FavoriteToggleProps {
  kind: FavKind;
  /** The id the page is opened by: a goal's ref, a habit's code, a task's id. */
  itemRef: string;
  /** What the side panel shows for it. */
  title: string;
  /** Where several stars share a page (a list of tasks): what this one is for, said after the action. */
  context?: string;
}

const STAR = 'M12 4.2l2.45 5.05 5.55.75-4.05 3.9.98 5.5L12 16.8l-4.93 2.6.98-5.5L4 10l5.55-.75z';

/** The star that adds one goal, habit or task to the favorites of the side panel, and takes it off. A
 *  44px toggle button: «aria-pressed» says whether it is on, and its name says what a press does. */
export function FavoriteToggle({ kind, itemRef, title, context }: FavoriteToggleProps) {
  const on = useFavorites().some((f) => f.kind === kind && f.ref === itemRef);
  // the item is on screen under its title now: a favorite stored under an older one follows it
  useEffect(() => {
    refreshFavoriteTitle(kind, itemRef, title);
  }, [kind, itemRef, title]);
  const action = on ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة';
  const name = context === undefined ? action : `${action}: ${context}`;
  return (
    <button
      type="button"
      class="fav-toggle"
      aria-pressed={on ? 'true' : 'false'}
      aria-label={name}
      title={name}
      onClick={() => toggleFavorite({ kind, ref: itemRef, title })}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={STAR} />
      </svg>
    </button>
  );
}
