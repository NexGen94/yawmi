import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { Icon } from './Icon';
import { more } from './icons';
import './more-menu.css';

export interface MoreMenuProps {
  /** The name of the button, with what it is for: «خيارات: القراءة». */
  label: string;
  /** The items: buttons and links, read in this order by Tab. A click on one closes the panel. */
  children: ComponentChildren;
}

/** «⋯»: the less used actions of a row behind one button (V3-04). A disclosure, not an ARIA menu: its items are
 *  ordinary buttons and links that Tab walks through, so no arrow key is the page's (D-171). Escape closes it and gives
 *  the focus back to the button; a press outside closes it too. */
export function MoreMenu({ label, children }: MoreMenuProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent): void => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div
      class="more-menu"
      ref={box}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        type="button"
        class="more-btn"
        aria-label={label}
        aria-expanded={open ? 'true' : 'false'}
        aria-controls={id}
        onClick={() => setOpen((was) => !was)}
      >
        <Icon icon={more} />
      </button>
      <div
        id={id}
        class="more-panel"
        hidden={!open}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest('button, a')) setOpen(false);
        }}
      >
        {children}
      </div>
    </div>
  );
}
