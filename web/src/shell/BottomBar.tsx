import { useId, useRef, useState } from 'preact/hooks';

import { CloseButton } from '../ui/CloseButton';
import { useModalLayer } from '../ui/layer';
import { BAR, isActive, navLink, navLinks } from './nav';
import { NavTree } from './NavTree';

const MORE_ICON = 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z';

/** «المزيد»: the whole navigation in a modal sheet from the bottom. A native <dialog> made modal by
 *  the shared layer: the focus moves in and stays, Escape and the backdrop close it, and the focus
 *  goes back to «المزيد». Choosing a link closes it. */
function NavSheet({ path, onClose }: { path: string; onClose(): void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalLayer(true, panel, onClose);
  return (
    <div class="layer layer-sheet">
      <div class="layer-backdrop" data-layer-backdrop aria-hidden="true" />
      <dialog ref={panel} open class="nav-sheet" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div class="sheet-grab" aria-hidden="true" />
        <div class="layer-head">
          <h2 id={titleId} class="layer-title">
            التنقل
          </h2>
          <CloseButton onClose={onClose} />
        </div>
        <nav class="nav-sheet-body" aria-label="كل الأقسام" data-layer-body>
          <NavTree path={path} prefix="sheet" onNavigate={onClose} />
        </nav>
      </dialog>
    </div>
  );
}

// Under 900px: a bar fixed at the bottom with exactly five entries, four routes and «المزيد».
export function BottomBar({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  // «المزيد» is marked when the page is one the bar does not hold.
  const elsewhere = navLinks().some((l) => !BAR.includes(l.href) && isActive(l.href, path));
  return (
    <>
      <nav class="bottom-bar" aria-label="التنقل السفلي">
        {BAR.map((href) => {
          const link = navLink(href);
          if (!link) return null;
          return (
            <a key={href} class="bar-item" href={href} aria-current={isActive(href, path) ? 'page' : undefined}>
              <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d={link.icon} />
              </svg>
              <span class="bar-label">{link.label}</span>
            </a>
          );
        })}
        <button
          type="button"
          class="bar-item"
          aria-haspopup="dialog"
          aria-expanded={open ? 'true' : 'false'}
          data-current={elsewhere ? '' : undefined}
          onClick={() => setOpen(true)}
        >
          <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d={MORE_ICON} />
          </svg>
          <span class="bar-label">المزيد</span>
        </button>
      </nav>
      {open && <NavSheet path={path} onClose={() => setOpen(false)} />}
    </>
  );
}
