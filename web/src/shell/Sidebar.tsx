import { useEffect, useRef, useState } from 'preact/hooks';

import { isSignedOutPath } from '../auth/paths';
import { Icon } from '../ui/Icon';
import { mark, panel } from '../ui/icons';
import { ConnectionStatus } from './ConnectionStatus';
import { FOOT } from './nav';
import { NavFavorites, NavGroups, NavItem } from './NavList';
import { AUTO_RAIL, useMedia } from './useMedia';

const NAV_ID = 'nav-main';
const RAIL_KEY = 'yawmi.rail';

function readRail(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === '1';
  } catch {
    return false;
  }
}

/** The mark beside the name (the v3 ring and dot). */
export function BrandMark() {
  return (
    <span class="brand-mark" aria-hidden="true">
      <Icon icon={mark} size={24} />
    </span>
  );
}

// The side panel (1200px and up) and the icon rail (640 to 1199px, or collapsed by hand at 1200px and up,
// remembered on this device): the name, the groups, the favorites, and the foot with the settings pinned at
// the bottom and the connection state. On the rail the labels give way to a tip and the favorites to one star.
// Under 640px it is drawn only on the pairing page, as a bar with the name.
export function Sidebar(props: { path: string }) {
  const [collapsed, setCollapsed] = useState(readRail);
  const autoRail = useMedia(AUTO_RAIL);
  const rail = collapsed || autoRail;
  // Without a session every item would lead back to the pairing page: it shows the name and the
  // connection state only (Task 24).
  const pairing = isSignedOutPath(props.path);

  // Where the list does scroll (a window shorter than the panel needs), the page the person is on is brought
  // into view with the least movement, on load and on every navigation (W18, H6).
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [props.path, rail]);

  const toggle = (): void => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      if (next) localStorage.setItem(RAIL_KEY, '1');
      else localStorage.removeItem(RAIL_KEY);
    } catch {
      /* storage blocked: for this visit only */
    }
  };

  return (
    <aside class="sidebar" aria-label="الشريط الجانبي" data-rail={rail ? '' : undefined}>
      <div class="sidebar-bar">
        <BrandMark />
        <span class="brand">يومي</span>
        {!pairing && !autoRail && (
          <button
            type="button"
            class="rail-button"
            aria-label="الشريط الجانبي"
            aria-expanded={collapsed ? 'false' : 'true'}
            aria-controls={NAV_ID}
            title="الشريط الجانبي"
            onClick={toggle}
          >
            <Icon icon={panel} flip={collapsed} />
          </button>
        )}
      </div>
      {!pairing && (
        <nav id={NAV_ID} ref={navRef} class="sidebar-nav" aria-label="التنقل الرئيسي">
          <NavGroups path={props.path} rail={rail} />
          <NavFavorites path={props.path} rail={rail} />
        </nav>
      )}
      <div class="sidebar-foot">
        {!pairing && (
          <ul class="nav-list foot-list" role="list">
            <li>
              <NavItem link={FOOT.settings} path={props.path} rail={rail} />
            </li>
          </ul>
        )}
        <ConnectionStatus />
      </div>
    </aside>
  );
}
