// Shared behaviour of the modal layers (Dialog, Drawer): focus moves in when one opens, Tab and
// Shift+Tab stay inside, focus that escapes is pulled back, Escape closes, and focus returns to
// whatever opened it. Only the topmost open layer answers, so Escape in a dialog inside a drawer
// closes the dialog alone.

import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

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

// The place a notice (Toast) is drawn while a layer is open: the status host of the topmost layer, between its body and
// its footer. Toast reads it with `useLayerNotice`, so the notice sits inside the layer: in its focus trap, in its
// reading order, and outside the inert part of the page.
let noticeHost: HTMLElement | null = null;
const noticeListeners = new Set<(host: HTMLElement | null) => void>();
// What had the focus last in each layer, apart from the notice: where the focus goes back when the notice goes.
const lastFocus = new WeakMap<HTMLElement, HTMLElement>();

function setNoticeHost(next: HTMLElement | null): void {
  if (next === noticeHost) return;
  noticeHost = next;
  for (const listener of noticeListeners) listener(next);
}

/** The status host of the topmost open layer (`.layer-notice`), or null with no layer open. Changes when a layer opens,
 *  closes, or another one comes on top. */
export function useLayerNotice(): HTMLElement | null {
  const [host, setHost] = useState<HTMLElement | null>(noticeHost);
  useLayoutEffect(() => {
    noticeListeners.add(setHost);
    setHost(noticeHost);
    return () => {
      noticeListeners.delete(setHost);
    };
  }, []);
  return host;
}

/** The notice went while a layer is open: the focus must not fall to <body>. It goes back to the control that had it
 *  last in that layer (else the first one, else the panel). Nothing happens when the focus is already in the layer. */
export function restoreLayerFocus(): void {
  const top = topLayer();
  const active = document.activeElement;
  if (!top || (active && active !== document.body && top.contains(active))) return;
  const back = lastFocus.get(top);
  const target = back?.isConnected && !back.closest('[inert]') ? back : (focusables(top)[0] ?? top);
  target.focus();
}

function topLayer(): HTMLElement | undefined {
  const innermost = open.filter((layer) => !open.some((other) => other !== layer && layer.contains(other)));
  return innermost.at(-1);
}

function isTop(root: HTMLElement): boolean {
  return topLayer() === root;
}

/** Locks root scrolling and marks every sibling branch outside the topmost open layer `inert`. */
function syncModalState(): void {
  const top = topLayer();
  setNoticeHost(top?.querySelector<HTMLElement>(':scope > .layer-notice') ?? null);
  if (!top) {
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

  if (savedHtmlOverflow === null) savedHtmlOverflow = document.documentElement.style.overflow;
  if (savedBodyOverflow === null) savedBodyOverflow = document.body.style.overflow;
  document.documentElement.style.overflow = 'hidden';
  document.body.style.overflow = 'hidden';

  const nextInert = new Set<HTMLElement>();
  let branch: HTMLElement | null = top.parentElement?.classList.contains('layer') ? top.parentElement : top;
  while (branch && branch !== document.body && branch !== document.documentElement) {
    const parent: HTMLElement | null = branch.parentElement;
    if (!parent) break;
    for (const child of parent.children) {
      if (
        child instanceof HTMLElement &&
        child !== branch &&
        child.tagName !== 'SCRIPT' &&
        child.tagName !== 'STYLE'
      ) {
        nextInert.add(child);
      }
    }
    branch = parent;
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
      if (first !== root) lastFocus.set(root, first);
    }

    const onKey = (event: KeyboardEvent): void => {
      if (!isTop(root)) return;
      if (event.key === 'Escape') {
        // A control in the middle of its own operation (a card lifted by its grip) answers Escape itself: it cancels
        // that operation, and the layer stays open.
        if ((event.target as Element | null)?.closest?.('[data-escape-own="true"]')) return;
        event.preventDefault();
        event.stopPropagation();
        close.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables(root);
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) {
        event.preventDefault();
        root.focus();
        return;
      }
      const active = document.activeElement;
      const outside = !root.contains(active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (!isTop(root) || !(event.target instanceof Node)) return;
      if (root.contains(event.target)) {
        if (event.target instanceof HTMLElement && !event.target.closest('.layer-notice')) lastFocus.set(root, event.target);
        return;
      }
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
