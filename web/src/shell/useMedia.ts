import { useEffect, useState } from 'preact/hooks';

// Navigation by size: under 640px a bottom tab bar; 640 to 1199px an icon rail with labels; 1200px and
// up the side panel (which the person can still collapse to the rail by hand).

/** The width where the bottom bar gives way to the rail. */
export const WIDE = '(min-width: 640px)';
/** From 1200px a page may draw two columns; under it, one. */
export const TWO_COLUMNS = '(min-width: 1200px)';
/** From 640 to 1199px the navigation is the rail, whatever the person chose. */
export const AUTO_RAIL = '(min-width: 640px) and (max-width: 1199px)';

export function matches(query: string): boolean {
  return typeof matchMedia === 'function' ? matchMedia(query).matches : true;
}

/** Whether a media query matches, kept up to date (on its change event and on resize). Read at the
 *  first render, so the right layout is drawn from the start. */
export function useMedia(query: string): boolean {
  const [on, set] = useState(() => matches(query));
  useEffect(() => {
    const update = (): void => set(matches(query));
    const list = typeof matchMedia === 'function' ? matchMedia(query) : null;
    list?.addEventListener?.('change', update);
    addEventListener('resize', update);
    update();
    return () => {
      list?.removeEventListener?.('change', update);
      removeEventListener('resize', update);
    };
  }, [query]);
  return on;
}
