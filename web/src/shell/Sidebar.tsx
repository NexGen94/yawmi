import { useState } from 'preact/hooks';

import { isSignedOutPath } from '../auth/paths';
import { ConnectionStatus } from './ConnectionStatus';
import { NavTree } from './NavTree';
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

/** The mark beside the name: a small wave. */
export function BrandMark() {
  return (
    <span class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">
        <path d="M3 9q3-3 6 0t6 0 6 0M3 15q3-3 6 0t6 0 6 0" />
      </svg>
    </span>
  );
}

// The deep-sea sidebar (900px and up): the name, the navigation, the connection state at the foot.
// It collapses to an 80px rail with one button (remembered on this device), and is always the rail
// between 900 and 1099px. Under 900px it is drawn only on the pairing page, as a bar with the name.
export function Sidebar(props: { path: string }) {
  const [collapsed, setCollapsed] = useState(readRail);
  const autoRail = useMedia(AUTO_RAIL);
  const rail = collapsed || autoRail;
  // Without a session every item would lead back to the pairing page: it shows the name and the
  // connection state only (Task 24).
  const pairing = isSignedOutPath(props.path);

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
    <aside class="sidebar" aria-label="الشريط الجانبي" data-rail={collapsed ? '' : undefined}>
      <div class="sidebar-bar">
        <BrandMark />
        <span class="brand">يومي</span>
        {!pairing && (
          <button
            type="button"
            class="rail-button"
            aria-label="الشريط الجانبي"
            aria-expanded={collapsed ? 'false' : 'true'}
            aria-controls={NAV_ID}
            title="الشريط الجانبي"
            onClick={toggle}
          >
            <svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M4 5h16v14H4zM15 5v14" />
            </svg>
          </button>
        )}
      </div>
      {!pairing && (
        <nav id={NAV_ID} class="sidebar-nav" aria-label="التنقل الرئيسي">
          <NavTree path={props.path} prefix="side" rail={rail} />
        </nav>
      )}
      <div class="sidebar-foot">
        <ConnectionStatus />
      </div>
    </aside>
  );
}
