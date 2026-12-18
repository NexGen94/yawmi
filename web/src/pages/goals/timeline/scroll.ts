// The scrolling of the roadmap's panel: it scrolls sideways by itself (the page never does), the column of names
// stays over its start, so «showing» a place means bringing it into the part of the panel that column leaves free.
// Every move is a change of the panel's own scrollLeft by a measured, physical distance, which reads the same in a
// right-to-left panel (where scrollLeft is 0 or negative) as in a left-to-right one. Nothing here scrolls the window.

import { type RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';

import { isRtl } from '../../../ui/direction';

/** The part of `panel` the plot shows, in viewport px: all of it but the column of names at its inline start. */
function freeSpan(panel: HTMLElement, side: HTMLElement | null): { left: number; right: number } {
  const box = panel.getBoundingClientRect();
  const sideWidth = side?.getBoundingClientRect().width ?? 0;
  const rtl = getComputedStyle(panel).direction !== 'ltr';
  return rtl ? { left: box.left, right: box.right - sideWidth } : { left: box.left + sideWidth, right: box.right };
}

const MARGIN = 16;

/** Scrolls `panel` sideways, as little as it takes, so that `target` is in its free part. */
export function reveal(panel: HTMLElement, side: HTMLElement | null, target: Element): void {
  const free = freeSpan(panel, side);
  const box = target.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return; // not laid out (a test page)
  if (box.width > free.right - free.left - 2 * MARGIN) {
    // wider than the free part: show where it starts, the edge reading begins from
    const rtl = getComputedStyle(panel).direction !== 'ltr';
    panel.scrollLeft += rtl ? box.right - (free.right - MARGIN) : box.left - (free.left + MARGIN);
  } else if (box.right > free.right - MARGIN) panel.scrollLeft += box.right - (free.right - MARGIN);
  else if (box.left < free.left + MARGIN) panel.scrollLeft += box.left - (free.left + MARGIN);
}

/** Scrolls `panel` sideways so that `target` sits in the middle of its free part. */
export function centre(panel: HTMLElement, side: HTMLElement | null, target: Element): void {
  const free = freeSpan(panel, side);
  const box = target.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return;
  panel.scrollLeft += (box.left + box.right) / 2 - (free.left + free.right) / 2;
}

/** The step of Shift with an arrow, in px. */
const PAN_STEP = 120;

/** How far, in px and physically (right is +), a key pans the plot of `panel`: Shift with an arrow moves it that way
 *  by a fixed step; Page Down goes on in time (the reading direction) and Page Up back, by the part in sight. 0 for
 *  any other key. */
function panDistance(panel: HTMLElement, side: HTMLElement | null, key: string, shift: boolean): number {
  if (shift && key === 'ArrowLeft') return -PAN_STEP;
  if (shift && key === 'ArrowRight') return PAN_STEP;
  if (key !== 'PageDown' && key !== 'PageUp') return 0;
  const page = Math.max(PAN_STEP, panel.clientWidth - (side?.offsetWidth ?? 0) - 2 * MARGIN);
  const forward = isRtl(panel) ? -page : page;
  return key === 'PageDown' ? forward : -forward;
}

/** Pans `panel` for a key that pans it, and says whether it did. */
export function panBy(panel: HTMLElement, side: HTMLElement | null, event: { key: string; shiftKey: boolean }): boolean {
  const distance = panDistance(panel, side, event.key, event.shiftKey);
  if (distance === 0) return false;
  panel.scrollLeft += distance;
  return true;
}

/** The width the plot has in `panel` beside the column of names, kept current as the panel is resized; 0 until it
 *  is measured. `shown` is whether the panel is in the page (the effect runs again when it comes). */
export function usePlotRoom(panel: RefObject<HTMLElement | null>, side: RefObject<HTMLElement | null>, shown: boolean): number {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return undefined;
    const measure = (): void => {
      const width = el.clientWidth - (side.current?.offsetWidth ?? 0);
      setRoom(width > 0 ? Math.floor(width) : 0);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [panel, side, shown]);
  return room;
}
