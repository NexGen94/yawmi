// How many columns a card is drawn in at its own width, so the habits card can count its rows as they are drawn. The
// rule is the one of the stylesheet (a list of two columns from 640px of container, board.css): both read the width of
// the cell, not the window. A browser without `ResizeObserver` reads it once and keeps it.

import { useLayoutEffect, useState } from 'preact/hooks';

/** The container width from which the lists of the board take two columns. */
export const TWO_COLUMNS_FROM = 640;

export function useColumns(): { ref(el: HTMLElement | null): void; columns: 1 | 2 } {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [columns, setColumns] = useState<1 | 2>(1);
  useLayoutEffect(() => {
    if (el === null) return;
    const read = (): void => setColumns(el.clientWidth >= TWO_COLUMNS_FROM ? 2 : 1);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return { ref: setEl, columns };
}
