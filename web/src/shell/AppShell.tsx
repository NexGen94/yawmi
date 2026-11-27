import type { ComponentChildren } from 'preact';
import { useLocation } from 'preact-iso';
import { useEffect } from 'preact/hooks';

import { installUnauthorizedWipe } from '../data/session';
import { installShortcuts } from '../lib/keys';
import { AskDrawer } from './AskDrawer';
import { BottomBar } from './BottomBar';
import { Sidebar } from './Sidebar';
import { SyncAlert } from './SyncAlert';
import { TopBar } from './TopBar';
import { useMedia, WIDE } from './useMedia';

/** Keeps document.title in sync with the current page heading: «<page name> · يومي». */
export function syncPageTitle(): void {
  const title = document.getElementById('main')?.querySelector('h1')?.textContent?.trim();
  document.title = title ? `${title} · يومي` : 'يومي';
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

export function AppShell(props: { children?: ComponentChildren }) {
  const { path } = useLocation();

  useEffect(() => installShortcuts(), []);
  // A session refused by the server (revoked, or its cookie dead): this browser's copy of the data
  // goes, then pairing (R-handover M-10).
  useEffect(() => installUnauthorizedWipe(), []);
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

  const pairing = path === '/pair';
  // One layout at a time (the media query, read before the first render): 900px and up the sidebar or
  // rail, under it the bottom bar with the «المزيد» sheet. So there is one navigation landmark.
  const wide = useMedia(WIDE);

  return (
    <div class="shell" data-layout={wide ? 'wide' : 'narrow'}>
      <a class="skip-link" href="#main" onClick={skip}>
        تخطي إلى المحتوى
      </a>
      {(wide || pairing) && <Sidebar path={path} />}
      <div class="shell-body">
        {/* No header before pairing: unpaired, «سؤال» cannot answer (R-handover m-6). Nor the notice
            about refused events: sending them again needs a session. */}
        {/* On /ask the header keeps the theme control but not «سؤال»: the page is the question, and a
            second «سؤال» above it opens the same thing twice (R-handover m-2). */}
        {!pairing && <TopBar narrow={!wide} ask={path !== '/ask'} />}
        {!pairing && <SyncAlert onDayPage={path === '/day' || path.startsWith('/day/')} />}
        <main id="main" class="page" tabIndex={-1}>
          {props.children}
        </main>
        {!wide && !pairing && <BottomBar path={path} />}
      </div>
      <AskDrawer />
    </div>
  );
}
