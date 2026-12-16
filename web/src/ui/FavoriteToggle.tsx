import { useEffect, useRef, useState } from 'preact/hooks';

import { type FavKind, MAX_FAVORITES, refreshFavoriteTitle, toggleFavorite, useFavorites } from '../data/favorites';
import { fmt } from '../lib/format';

export interface FavoriteToggleProps {
  kind: FavKind;
  /** The id the page is opened by: a goal's ref, a habit's code, a task's id. */
  itemRef: string;
  /** What the side panel shows for it. */
  title: string;
  /** Where several stars share a page (a list of tasks): what this one is for, said after the action. */
  context?: string;
}

/** What a refused star says, beside the star (D-171 #8): nothing was dropped, and what to do is told without an order. */
export const FULL_NOTE = (): string => `المفضلة ممتلئة (${fmt.num(MAX_FAVORITES)}). تتّسع لغيرها بعد إزالة بعضها`;

const STAR = 'M12 4.2l2.45 5.05 5.55.75-4.05 3.9.98 5.5L12 16.8l-4.93 2.6.98-5.5L4 10l5.55-.75z';

/** The star that adds one goal, habit or task to the favorites of the side panel, and takes it off. A
 *  44px toggle button: «aria-pressed» says whether it is on, and its name says what a press does. */
export function FavoriteToggle({ kind, itemRef, title, context }: FavoriteToggleProps) {
  const on = useFavorites().some((f) => f.kind === kind && f.ref === itemRef);
  const [refused, setRefused] = useState(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  // the refusal is about the press that was made: it goes with the next change of the star, or after a while
  useEffect(() => {
    setRefused(false);
  }, [on, kind, itemRef]);
  useEffect(() => {
    if (!refused) return;
    const timer = setTimeout(() => setRefused(false), 8000);
    return () => clearTimeout(timer);
  }, [refused]);
  // the item is on screen under its title now: a favorite stored under an older one follows it
  useEffect(() => {
    refreshFavoriteTitle(kind, itemRef, title);
  }, [kind, itemRef, title]);
  const action = on ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة';
  const name = context === undefined ? action : `${action}: ${context}`;
  const press = (): void => {
    setRefused(false);
    void toggleFavorite({ kind, ref: itemRef, title }).then((done) => {
      if (!done && alive.current) setRefused(true);
    });
  };
  return (
    <>
      <button type="button" class="fav-toggle" aria-pressed={on ? 'true' : 'false'} aria-label={name} title={name} onClick={press}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d={STAR} />
        </svg>
      </button>
      {/* in the page from the start: a live region that appears with its words is not read out reliably */}
      <span class="fav-refusal" role="status">
        {refused && FULL_NOTE()}
      </span>
    </>
  );
}
