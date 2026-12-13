import type { ComponentChildren } from 'preact';
import { useLocation } from 'preact-iso';
import { useEffect } from 'preact/hooks';

import { useSessionGuard } from '../auth/guard';
import { isSignedOutPath, PAIR_PATH } from '../auth/paths';
import { installTabSync } from '../auth/tabs';
import { installUnauthorizedWipe } from '../data/session';
import { installShortcuts } from '../lib/keys';
import { dropOfferedSettings, useSettings } from '../settings/data';
import { AskDrawer } from './AskDrawer';
import { BottomBar } from './BottomBar';
import { QuickLogHost } from './QuickLog';
import { QuickRail } from './QuickRail';
import { SectionSwitch } from './SectionSwitch';
import { SessionBar } from './SessionBar';
import { SessionLock } from './SessionLock';
import { ShortcutsDialog } from './ShortcutsDialog';
import { Sidebar } from './Sidebar';
import { SyncAlert } from './SyncAlert';
import { TopBar } from './TopBar';
import { syncHead } from './head';
import { useMedia, WIDE } from './useMedia';

/** Keeps document.title in sync with the current page heading: «<page name> · يومي». */
export function syncPageTitle(): void {
  const title = document.getElementById('main')?.querySelector('h1')?.textContent?.trim();
  document.title = title ? `${title} · يومي` : 'يومي';
  syncHead(location.pathname);
}

/** After a route change (the lazy page loaded and rendered), focus moves to the page heading so a
 *  screen reader starts on the new page, unless focus is still inside #main (same-page sub-routes). */
export function focusPageHeading(): void {
  syncPageTitle();
  const main = document.getElementById('main');
  if (!main) return;
  const active = document.activeElement;
  if (active && active !== main && main.contains(active)) return;
  const heading = main.querySelector<HTMLElement>('h1') ?? main;
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

/** Reads the settings once a session is in use, so the time zone and the week start of the person are in
 *  force on whatever page was opened first: a page that never reads them (the habits, the goals, the
 *  journal) would otherwise compute its day, and stamp its queued events, in the default zone. */
function SessionCalendar() {
  useSettings({ offer: true });
  useEffect(() => dropOfferedSettings, []);
  return null;
}

export function AppShell(props: { children?: ComponentChildren }) {
  const { path } = useLocation();

  useEffect(() => installShortcuts(), []);
  // A session refused by the server (revoked, or its cookie dead): this browser's copy of the data
  // goes, then the sign-in (R-handover M-10, #66).
  useEffect(() => installUnauthorizedWipe(), []);
  // Another tab changed the person or signed out: this one follows (#66).
  useEffect(() => installTabSync(), []);
  // A page that needs a session, opened without one, goes to /login (#66).
  useSessionGuard(path);
  useEffect(() => {
    syncPageTitle();
  }, [path]);
  // A page whose heading comes from data (a goal, a habit) writes a generic one first and its own
  // name when the data has come: the tab title follows the heading, not only the route (R-handover m-18).
  useEffect(() => {
    const main = document.getElementById('main');
    if (!main || typeof MutationObserver === 'undefined') return;
    const watch = new MutationObserver(syncPageTitle);
    watch.observe(main, { subtree: true, childList: true, characterData: true });
    return () => watch.disconnect();
  }, []);

  const skip = (event: MouseEvent): void => {
    event.preventDefault();
    document.getElementById('main')?.focus();
  };

  // Without a session (pairing, the sign-in and its callback) there is no navigation and no header.
  const pairing = isSignedOutPath(path);
  // The sign-in pages carry the name in their own card; the pairing page keeps the bar with the name.
  const signingIn = pairing && path !== PAIR_PATH;
  // One layout at a time (the media query, read before the first render): 640px and up the rail or the
  // side panel, under it the bottom bar. So there is one navigation landmark «التنقل الرئيسي».
  const wide = useMedia(WIDE);

  return (
    <div class="shell" data-layout={wide ? 'wide' : 'narrow'} data-signed-out={signingIn ? '' : undefined}>
      <a class="skip-link" href="#main" onClick={skip}>
        تخطي إلى المحتوى
      </a>
      {!pairing && <SessionCalendar />}
      {(wide || pairing) && !signingIn && <Sidebar path={path} />}
      <div class="shell-body">
        {/* No header before pairing: unpaired, «سؤال» cannot answer (R-handover m-6). Nor the notice
            about refused events: sending them again needs a session. */}
        {/* On /ask the header keeps the theme control but not «سؤال»: the page is the question, and a
            second «سؤال» above it opens the same thing twice (R-handover m-2). */}
        {!pairing && <TopBar narrow={!wide} ask={path !== '/ask'} path={path} />}
        {!pairing && <SyncAlert onDayPage={path === '/day' || path.startsWith('/day/')} />}
        <main id="main" class="page" tabIndex={-1}>
          {!wide && !pairing && <SectionSwitch path={path} />}
          {props.children}
        </main>
        {!wide && !pairing && <SessionBar key={path} path={path} place="bar" />}
        {!wide && !pairing && <BottomBar path={path} />}
      </div>
      {/* The third column from 1200px, a floating button under it; not on the pages without a session. */}
      {!pairing && <QuickRail />}
      {/* Not on the pages without a session: the drawer holds one person's question and answer, and
          those pages are where one person leaves and the next arrives (SEC-5 round 4). */}
      {!pairing && <AskDrawer />}
      {!pairing && <QuickLogHost />}
      {!pairing && <ShortcutsDialog />}
      <SessionLock />
    </div>
  );
}
