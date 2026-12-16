import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { Icon, type IconShape } from '../../ui/Icon';
import './MenuButton.css';

export interface MenuItem {
  key: string;
  label: string;
  /** A place to go; otherwise `onPick` runs. */
  href?: string;
  onPick?(): void;
  /** The item opens a dialog. */
  dialog?: boolean;
}

/** A button that shows a short list of things to do («جديد», «إضافة»). A disclosure, not a menu: Tab moves through
 *  the items, Enter or Space picks one, Escape closes the list and gives the focus back to the button (D-171: no other
 *  keys). Picking an item puts the focus back on the button first, so a dialog it opens returns the focus there. */
export function MenuButton({
  label,
  name,
  icon,
  primary = false,
  items,
}: {
  label: string;
  /** The button's accessible name when the visible word alone is ambiguous on the page (it must contain `label`, so
   *  the name said and the word seen agree: WCAG 2.5.3). */
  name?: string;
  icon?: IconShape;
  primary?: boolean;
  items: readonly MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent): void => {
      if (box.current !== null && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  return (
    <div
      class="menu-button"
      ref={box}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <button
        ref={toggle}
        type="button"
        class={primary ? 'btn btn-primary' : 'btn'}
        aria-label={name}
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
      >
        {icon !== undefined && <Icon icon={icon} size={16} />}
        {label}
      </button>
      <ul id={listId} class="menu-button-list" hidden={!open}>
        {open &&
          items.map((item) => (
            <li key={item.key}>
              {item.href !== undefined ? (
                <a class="menu-button-item" href={item.href}>
                  {item.label}
                </a>
              ) : (
                <button
                  type="button"
                  class="menu-button-item"
                  aria-haspopup={item.dialog ? 'dialog' : undefined}
                  onClick={() => {
                    toggle.current?.focus();
                    setOpen(false);
                    item.onPick?.();
                  }}
                >
                  {item.label}
                </button>
              )}
            </li>
          ))}
      </ul>
    </div>
  );
}
