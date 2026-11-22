import type { ComponentChildren } from 'preact';
import { useLocation } from 'preact-iso';
import { useEffect } from 'preact/hooks';

import { installUnauthorizedWipe } from '../data/session';
import { installShortcuts } from '../lib/keys';
import { AskDrawer } from './AskDrawer';
import { Sidebar } from './Sidebar';
import { SyncAlert } from './SyncAlert';
import { TopBar } from './TopBar';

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

  const skip = (event: MouseEvent): void => {
    event.preventDefault();
    document.getElementById('main')?.focus();
  };

  return (
    <div class="shell">
      <a class="skip-link" href="#main" onClick={skip}>
        تخطي إلى المحتوى
      </a>
      <Sidebar path={path} />
      <div class="shell-body">
        {/* No «سؤال» before pairing: unpaired, it cannot answer (R-handover m-6). Nor the notice
            about refused events: sending them again needs a session. */}
        {/* Nor on /ask: the page is the question, and a second «سؤال» above it opens the same thing
            twice (R-handover m-2). */}
        {path !== '/pair' && path !== '/ask' && <TopBar />}
        {path !== '/pair' && <SyncAlert onDayPage={path === '/day' || path.startsWith('/day/')} />}
        <main id="main" class="page" tabIndex={-1}>
          {props.children}
        </main>
      </div>
      <AskDrawer />
    </div>
  );
}
