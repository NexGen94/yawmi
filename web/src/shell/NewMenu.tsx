import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { Icon } from '../ui/Icon';
import { calplus, ccheck, listplus, plus } from '../ui/icons';
import { openQuickLog } from './overlays';

// «جديد» in the top bar (D-172, D-171: the quick add is a visible button, not a rail and not a key): a task, an
// appointment, or logging a habit now. Under 640px the same three choices are behind the round «+» of the bottom bar
// (`bar`). Escape closes it and returns the focus to the button; a press outside, or the focus leaving it, closes it.
// The button is the opener that the quick log and the appointment dialog give the focus back to: choosing an item
// puts the focus on it first, so it is still there when the item's own page or dialog closes.

export function NewMenu({ bar = false }: { bar?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // V3-13 (D-188): the menu of the floating bar opens upward, where the notice of the toast dock stands. While it is
  // open the dock stands above it (components.css reads --dock-lift), so neither covers the other; it comes back down
  // when the menu closes. A running session draws its bar over the floating bar (layout.css), so the menu first stands
  // clear above where that bar is drawn (--pop-lift, review of PR 220), and the dock follows the menu's new top. In a
  // short window (390×390) the menu keeps a gap below the top bar (--pop-max: it scrolls inside its box), and when there
  // is no room left for the notice above it, the notice yields while the menu is open (html.dock-yields, components.css)
  // and comes back when it closes. Read again when the window changes size.
  useLayoutEffect(() => {
    const pop = menu.current;
    if (!open || !bar || !pop) return;
    const root = document.documentElement;
    const measure = (): void => {
      const style = getComputedStyle(root);
      const gap = parseFloat(style.getPropertyValue('--sp-2')) || 8;
      const hit = parseFloat(style.getPropertyValue('--hit')) || 44;
      pop.style.removeProperty('--pop-lift');
      pop.style.removeProperty('--pop-max');
      root.classList.remove('dock-yields');
      const own = pop.getBoundingClientRect();
      const drawn = own.height > 0;
      const sess = document.querySelector('.sess-bar')?.getBoundingClientRect();
      const lift = drawn && sess && sess.height > 0 ? Math.max(0, Math.ceil(own.bottom - (sess.top - gap))) : 0;
      if (lift > 0) pop.style.setProperty('--pop-lift', `${lift}px`);
      // the highest the menu (and the notice) may stand: a gap below the top bar
      const topBar = document.querySelector('.topbar')?.getBoundingClientRect();
      const ceiling = (topBar && topBar.height > 0 ? topBar.bottom : 0) + gap;
      const foot = own.bottom - lift;
      if (drawn && foot - own.height < ceiling) pop.style.setProperty('--pop-max', `${Math.max(hit, Math.floor(foot - ceiling))}px`);
      // the top edge where the menu is drawn now, after the lift and the cap
      const top = pop.getBoundingClientRect().top;
      root.style.setProperty('--dock-lift', `${Math.max(0, Math.round(window.innerHeight - top + gap))}px`);
      // the notice (one line of a notice when there is none yet) stands a gap above the menu, under the ceiling
      const dock = document.querySelector('.toast-dock')?.getBoundingClientRect().height ?? 0;
      if (drawn && top - gap - Math.max(dock, hit) < ceiling) root.classList.add('dock-yields');
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      root.style.removeProperty('--dock-lift');
      root.classList.remove('dock-yields');
    };
  }, [open, bar]);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = (back: boolean): void => {
    setOpen(false);
    if (back) button.current?.focus();
  };
  /** An item was chosen: the menu goes, and the button keeps the focus for whatever the item opens. */
  const chosen = (): void => {
    setOpen(false);
    button.current?.focus();
  };

  const move = (step: 1 | -1): void => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + step + items.length) % items.length]?.focus();
  };

  return (
    <div
      class={bar ? 'new-menu new-menu-bar' : 'new-menu'}
      ref={root}
      onFocusOut={(event) => {
        // the focus went to somewhere outside the menu: it closes (a null target is a press, which the pointer handler sees)
        const next = event.relatedTarget;
        if (open && next instanceof Node && !root.current?.contains(next)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          close(true);
        } else if (event.key === 'Tab') {
          // Tab leaves the menu: it closes, and the focus goes on from the button
          button.current?.focus();
          setOpen(false);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          move(event.key === 'ArrowDown' ? 1 : -1);
        }
      }}
    >
      <button
        type="button"
        class={bar ? 'bar-plus' : 'btn-new'}
        ref={button}
        data-quick-log-opener=""
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? menuId : undefined}
        aria-label={bar ? 'إضافة سريعة' : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon icon={plus} size={bar ? 24 : 20} />
        {!bar && <span>جديد</span>}
      </button>
      {open && (
        <div class={bar ? 'pop pop-end pop-up' : 'pop pop-end'} id={menuId} ref={menu} role="menu" aria-label="جديد">
          <a class="pop-item" role="menuitem" href="/tasks?new=1" onClick={chosen}>
            <Icon icon={listplus} />
            <span class="pi-t">مهمة</span>
          </a>
          <a class="pop-item" role="menuitem" href="/calendar?new=event" onClick={chosen}>
            <Icon icon={calplus} />
            <span class="pi-t">موعد</span>
          </a>
          <button
            type="button"
            class="pop-item"
            role="menuitem"
            onClick={() => {
              chosen();
              openQuickLog();
            }}
          >
            <Icon icon={ccheck} />
            <span class="pi-t">تسجيل عادة</span>
          </button>
        </div>
      )}
    </div>
  );
}
