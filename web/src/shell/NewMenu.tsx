import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { Icon } from '../ui/Icon';
import { openQuickLog } from './overlays';

// «جديد» in the top bar (D-172, D-171: the quick add is a visible button, not a rail and not a key): a task, an
// appointment, or logging a habit now. Escape closes it and returns the focus to the button; a press outside
// closes it. The button is the opener the quick log gives the focus back to.

export function NewMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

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

  const move = (step: 1 | -1): void => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + step + items.length) % items.length]?.focus();
  };

  return (
    <div
      class="new-menu"
      ref={root}
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          close(true);
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          move(event.key === 'ArrowDown' ? 1 : -1);
        }
      }}
    >
      <button
        type="button"
        class="btn-new"
        ref={button}
        data-quick-log-opener=""
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="plus" />
        <span>جديد</span>
      </button>
      {open && (
        <div class="pop pop-end" id={menuId} role="menu" aria-label="جديد">
          <a class="pop-item" role="menuitem" href="/tasks?new=1" onClick={() => close(false)}>
            <Icon name="listplus" />
            <span class="pi-t">مهمة</span>
          </a>
          <a class="pop-item" role="menuitem" href="/calendar?new=event" onClick={() => close(false)}>
            <Icon name="calplus" />
            <span class="pi-t">موعد</span>
          </a>
          <button
            type="button"
            class="pop-item"
            role="menuitem"
            onClick={() => {
              close(false);
              // the quick log takes the focused element as its opener: the button of the menu, which stays
              button.current?.focus();
              openQuickLog();
            }}
          >
            <Icon name="ccheck" />
            <span class="pi-t">تسجيل عادة</span>
          </button>
        </div>
      )}
    </div>
  );
}
