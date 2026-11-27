import { useEffect, useState } from 'preact/hooks';

/** The wide layout (sidebar or rail): 900px and up. Under it, the bottom bar and the «المزيد» sheet. */
export const WIDE = '(min-width: 900px)';
/** Between 900 and 1099px the sidebar is always the 80px rail. */
export const AUTO_RAIL = '(min-width: 900px) and (max-width: 1099px)';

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
