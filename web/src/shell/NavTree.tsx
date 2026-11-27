import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { holdsCurrent, isActive, NAV, type NavLink, type NavParent } from './nav';

function Icon({ d, class: cls = 'nav-icon' }: { d: string; class?: string }) {
  return (
    <svg class={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

/** On the rail the words are hidden: `tip` gives each icon its word as a tooltip. */
function Item({ link, path, onNavigate, tip = false }: { link: NavLink; path: string; onNavigate?: () => void; tip?: boolean }) {
  return (
    <a
      class="nav-link"
      href={link.href}
      aria-current={isActive(link.href, path) ? 'page' : undefined}
      title={tip ? link.label : undefined}
      onClick={onNavigate}
    >
      <Icon d={link.icon} />
      <span class="nav-label">{link.label}</span>
    </a>
  );
}

interface BranchProps {
  parent: NavParent;
  path: string;
  prefix: string;
  /** The 80px rail: the children open in a flyout beside it instead of under the parent. */
  rail: boolean;
  onNavigate?: () => void;
}

/** A collapsible parent: a real disclosure button. It opens by itself when one of its children is the
 *  page. On the rail it opens a flyout; Escape closes it and gives the focus back. */
function Branch({ parent, path, prefix, rail, onNavigate }: BranchProps) {
  const current = holdsCurrent(parent, path);
  const [open, setOpen] = useState(current);
  const [flyout, setFlyout] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const subId = `${prefix}-sub-${parent.id}`;
  const popId = `${prefix}-pop-${parent.id}`;

  // A child became the page (a link, a shortcut, the back button): the parent shows it.
  useEffect(() => {
    if (current) setOpen(true);
  }, [current]);
  // A new page, or leaving the rail, closes the flyout.
  useEffect(() => setFlyout(false), [path, rail]);

  const closeFlyout = (focusBack: boolean): void => {
    setFlyout(false);
    if (focusBack) button.current?.focus();
  };

  useLayoutEffect(() => {
    const el = pop.current;
    const trigger = button.current;
    if (!flyout || !el || !trigger) return;
    // Beside the rail, at the height of the parent, kept inside the window.
    const r = trigger.getBoundingClientRect();
    const top = Math.max(12, Math.min(innerHeight - el.offsetHeight - 12, r.top));
    el.style.insetBlockStart = `${Math.round(top)}px`;
    el.style.insetInlineStart = `${Math.round(Math.max(88, innerWidth - r.left + 12))}px`;
    el.querySelector<HTMLElement>('a[href]')?.focus();
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!el.contains(target) && !trigger.contains(target)) setFlyout(false);
    };
    const onResize = (): void => setFlyout(false);
    document.addEventListener('pointerdown', onPointer);
    addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      removeEventListener('resize', onResize);
    };
  }, [flyout]);

  const onPopKey = (event: KeyboardEvent): void => {
    const links = [...(pop.current?.querySelectorAll<HTMLElement>('a[href]') ?? [])];
    const i = links.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeFlyout(true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      links[(i + step + links.length) % links.length]?.focus();
    } else if (event.key === 'Tab') {
      setFlyout(false);
    }
  };

  const expanded = rail ? flyout : open;
  return (
    <div class="nav-branch">
      <button
        ref={button}
        type="button"
        class="nav-link nav-parent"
        data-current={current ? '' : undefined}
        aria-expanded={expanded ? 'true' : 'false'}
        aria-controls={rail ? popId : subId}
        title={rail ? parent.label : undefined}
        onClick={() => (rail ? setFlyout(!flyout) : setOpen(!open))}
      >
        <Icon d={parent.icon} />
        <span class="nav-label">{parent.label}</span>
        <Icon class="nav-chevron" d="M6 9l6 6 6-6" />
      </button>
      <div class="nav-sub" id={subId} hidden={rail || !open}>
        <ul class="nav-sub-list" role="list">
          {parent.children.map((child) => (
            <li key={child.href}>
              <Item link={child} path={path} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      </div>
      {rail && (
        <div ref={pop} class="rail-pop" id={popId} role="group" aria-label={parent.label} hidden={!flyout} onKeyDown={onPopKey}>
          <p class="rail-pop-title" aria-hidden="true">
            {parent.label}
          </p>
          {parent.children.map((child) => (
            <a
              key={child.href}
              class="rail-pop-link"
              href={child.href}
              aria-current={isActive(child.href, path) ? 'page' : undefined}
              onClick={() => closeFlyout(false)}
            >
              {child.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export interface NavTreeProps {
  path: string;
  /** Prefix of the ids, so two trees (sidebar, sheet) never share one. */
  prefix: string;
  rail?: boolean;
  /** Called when a link is chosen (the sheet closes). */
  onNavigate?: () => void;
}

/** The sections of the navigation: two items, «المسارات», then the last three pushed to the bottom. */
export function NavTree({ path, prefix, rail = false, onNavigate }: NavTreeProps) {
  return (
    <>
      {NAV.map((section) => {
        const labelId = section.label ? `${prefix}-group-${section.id}` : undefined;
        return (
          <div class={`nav-section nav-section-${section.id}`} key={section.id}>
            {section.label && (
              <p class="nav-group-label" id={labelId}>
                {section.label}
              </p>
            )}
            <ul class="nav-list" role="list" aria-labelledby={labelId}>
              {section.items.map((item) => (
                <li key={item.kind === 'parent' ? item.id : item.href}>
                  {item.kind === 'parent' ? (
                    <Branch parent={item} path={path} prefix={prefix} rail={rail} onNavigate={onNavigate} />
                  ) : (
                    <Item link={item} path={path} onNavigate={onNavigate} tip={rail} />
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}
