// Shared behaviour of the modal layers (Dialog, Drawer): focus moves in when one opens, Tab and
// Shift+Tab stay inside, focus that escapes is pulled back, Escape closes, and focus returns to
// whatever opened it. Only the topmost open layer answers, so Escape in a dialog inside a drawer
// closes the dialog alone.

import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

const FOCUSABLE = [
  'a[href]:not([tabindex="-1"])',
  'button:not([disabled]):not([tabindex="-1"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([tabindex="-1"])',
  'summary:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function isHiddenInClosedDetails(el: HTMLElement): boolean {
  const details = el.closest('details');
  if (!details || details.open) return false;
  const summary = details.querySelector(':scope > summary');
  return !summary?.contains(el);
}

/** The elements Tab can reach inside `root`, in document order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.closest('[inert], [hidden]') && !isHiddenInClosedDetails(el),
  );
}

// Open layers, in the order they opened. The topmost is the last one that contains no other.
const open: HTMLElement[] = [];
const inertByLayer = new Set<HTMLElement>();
let savedHtmlOverflow: string | null = null;
let savedBodyOverflow: string | null = null;

// What the toast dock is measured against, watched while a layer is open (see trackDock).
let unwatch: (() => void) | null = null;

/** The gap between the dock and the footer of the layer it stands above, in px. */
const DOCK_GAP = 16;

/** The docks that hold a notice now: they stay usable while a layer is open, and Tab reaches them. */
function docks(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.toast-dock')].filter((dock) => dock.querySelector(':scope > .toast'));
}

/** Stands the toast dock above the footer of the topmost layer, from where that footer really is on screen: a centred
 *  dialog's footer is far from the bottom of the window, a sheet's is at it. Set in px on <html> (`--dock-offset`),
 *  and re-measured when the footer changes size, when the window does, and when the panel finishes its entrance.
 *  The measurement is only read by the dock; the footer's own size never depends on it. With no layout to measure
 *  (0px) the stylesheet's fallback for `html[data-layer]` stays. */
function trackDock(top: HTMLElement | undefined): void {
  unwatch?.();
  unwatch = null;
  const style = document.documentElement.style;
  if (!top) {
    style.removeProperty('--dock-offset');
    style.removeProperty('--dock-clear');
    return;
  }
  const target = top.querySelector<HTMLElement>(':scope > .layer-actions') ?? top;
  const notice = docks()[0]?.querySelector<HTMLElement>(':scope > .toast') ?? null;
  const measure = (): void => {
    const rect = target.getBoundingClientRect();
    if (rect.height > 0) style.setProperty('--dock-offset', `${Math.max(0, Math.round(window.innerHeight - rect.top + DOCK_GAP))}px`);
    else style.removeProperty('--dock-offset');
    // The notice stands over the bottom of the layer's body: the body gets that much more room to scroll, so its
    // last control can be brought out from under it. It is the body's own padding; the footer's size never reads it.
    const height = notice?.getBoundingClientRect().height ?? 0;
    if (height > 0) style.setProperty('--dock-clear', `${Math.round(height + DOCK_GAP)}px`);
    else style.removeProperty('--dock-clear');
  };
  measure();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  observer?.observe(target);
  if (notice) observer?.observe(notice);
  window.addEventListener('resize', measure);
  top.addEventListener('animationend', measure);
  unwatch = () => {
    observer?.disconnect();
    window.removeEventListener('resize', measure);
    top.removeEventListener('animationend', measure);
  };
}

/** What Tab can reach while `root` is the topmost layer: its own controls and those of a live toast dock, in
 *  document order (the dock is usually earlier in the page, so Tab goes from it into the layer). */
function scope(root: HTMLElement): HTMLElement[] {
  const all = [...focusables(root), ...docks().flatMap(focusables)];
  return all.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

function inScope(root: HTMLElement, node: Node | null): boolean {
  return node !== null && (root.contains(node) || docks().some((dock) => dock.contains(node)));
}

function topLayer(): HTMLElement | undefined {
  const innermost = open.filter((layer) => !open.some((other) => other !== layer && layer.contains(other)));
  return innermost.at(-1);
}

function isTop(root: HTMLElement): boolean {
  return topLayer() === root;
}

/** Locks root scrolling and marks every branch outside the topmost open layer and the live toast docks `inert`.
 *  While a layer is open `<html>` carries `data-layer`, which lifts the toast dock above the layer's footer. */
function syncModalState(): void {
  const top = topLayer();
  trackDock(top);
  if (!top) {
    document.documentElement.removeAttribute('data-layer');
    for (const el of inertByLayer) {
      el.inert = false;
      el.removeAttribute('inert');
    }
    inertByLayer.clear();
    if (savedHtmlOverflow !== null) {
      document.documentElement.style.overflow = savedHtmlOverflow;
      savedHtmlOverflow = null;
    }
    if (savedBodyOverflow !== null) {
      document.body.style.overflow = savedBodyOverflow;
      savedBodyOverflow = null;
    }
    return;
  }

  document.documentElement.setAttribute('data-layer', '');
  if (savedHtmlOverflow === null) savedHtmlOverflow = document.documentElement.style.overflow;
  if (savedBodyOverflow === null) savedBodyOverflow = document.body.style.overflow;
  document.documentElement.style.overflow = 'hidden';
  document.body.style.overflow = 'hidden';

  // Two branches stay live: the topmost layer (with its backdrop) and every dock that holds a notice, so that
  // «تراجع» can be reached while a dialog is open. Everything else beside them, level by level up to <body>, is inert.
  const keep = new Set<Element>();
  for (const start of [top.parentElement?.classList.contains('layer') ? top.parentElement : top, ...docks()]) {
    for (let el: Element | null = start; el && el !== document.documentElement; el = el.parentElement) keep.add(el);
  }
  const nextInert = new Set<HTMLElement>();
  for (const el of keep) {
    const parent = el.parentElement;
    if (el === document.body || !parent) continue;
    for (const child of parent.children) {
      if (child instanceof HTMLElement && !keep.has(child) && child.tagName !== 'SCRIPT' && child.tagName !== 'STYLE') {
        nextInert.add(child);
      }
    }
  }

  for (const el of [...inertByLayer]) {
    if (!nextInert.has(el)) {
      el.inert = false;
      el.removeAttribute('inert');
      inertByLayer.delete(el);
    }
  }
  for (const el of nextInert) {
    if (!inertByLayer.has(el) && !el.inert && !el.hasAttribute('inert')) {
      el.inert = true;
      el.setAttribute('inert', '');
      inertByLayer.add(el);
    }
  }
}

/** Tells the layers that a toast dock came or went: a notice that appears while a dialog is open must be reachable
 *  (not inert) at once, and one that goes must be inert again with the rest of the page. */
export function refreshModalState(): void {
  if (open.length > 0) syncModalState();
}

/** Makes `panel` a modal layer while `isOpen`. The first focusable element inside the part marked
 *  `data-layer-body` takes the focus, else the first one that is not the close button (marked
 *  `data-layer-close`), else the close button, else the panel itself. */
export function useModalLayer(isOpen: boolean, panel: RefObject<HTMLElement | null>, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;

  // A layout effect, not useEffect: Preact 11 runs effect cleanups after the next paint, which
  // would leave the focus on <body> for a frame after closing. This runs in the commit itself.
  useLayoutEffect(() => {
    const root = panel.current;
    if (!isOpen || !root) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    open.push(root);
    syncModalState();

    if (!root.contains(document.activeElement)) {
      const body = root.querySelector<HTMLElement>('[data-layer-body]');
      const all = focusables(root);
      const first =
        (body && focusables(body)[0]) ?? all.find((el) => el.dataset.layerClose === undefined) ?? all[0] ?? root;
      first.focus();
    }

    const onKey = (event: KeyboardEvent): void => {
      if (!isTop(root)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = scope(root);
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) {
        event.preventDefault();
        root.focus();
        return;
      }
      const active = document.activeElement;
      const outside = !inScope(root, active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (!isTop(root) || !(event.target instanceof Node) || inScope(root, event.target)) return;
      (focusables(root)[0] ?? root).focus();
    };
    const backdrop = root.parentElement?.querySelector<HTMLElement>('[data-layer-backdrop]');
    const onBackdropClick = (): void => {
      if (isTop(root)) close.current();
    };

    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    backdrop?.addEventListener('click', onBackdropClick);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      backdrop?.removeEventListener('click', onBackdropClick);
      open.splice(open.indexOf(root), 1);
      syncModalState();
      if (opener?.isConnected) opener.focus();
    };
  }, [isOpen, panel]);
}
