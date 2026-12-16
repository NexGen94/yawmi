// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as appModule from '../src/app';
import { App } from '../src/app';
import { onAskOpen, openAsk } from '../src/ask/controller';
import { installShortcuts } from '../src/lib/keys';
import { navigate } from '../src/lib/navigate';
import HomePage from '../src/pages/home';
import { AppShell, focusPageHeading } from '../src/shell/AppShell';
import { ConnectionStatus, OfflineNote } from '../src/shell/ConnectionStatus';
import { TopBar } from '../src/shell/TopBar';
import { UpdatePrompt } from '../src/shell/UpdatePrompt';

const go = (path: string): void => history.replaceState(null, '', path);
const setWidth = (width: number): void => {
  window.innerWidth = width;
  window.dispatchEvent(new Event('resize'));
};
const store = (): void => {
  try {
    localStorage.clear();
  } catch {
    /* no storage */
  }
};

/** Counts openAsk() calls through the public subscription for the length of one test. */
function countAsk(): { count: () => number; stop: () => void } {
  let n = 0;
  const stop = onAskOpen(() => {
    n += 1;
  });
  return { count: () => n, stop };
}

// The home page reads the API. These tests are about the shell, so the network is simply down.
beforeEach(() => {
  go('/');
  store();
  setWidth(1440);
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
});
afterEach(() => vi.unstubAllGlobals());

describe('the app shell', () => {
  // Review of #72, SHOULD 4: one stable name, and aria-expanded alone says whether it is open.
  it('collapses to the 80px rail and back with one button, and remembers it', () => {
    const { unmount } = render(<App />);
    const toggle = screen.getByRole('button', { name: 'الشريط الجانبي' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    const side = screen.getByRole('complementary', { name: 'الشريط الجانبي' });
    expect(side.hasAttribute('data-rail')).toBe(true);
    expect(screen.getByRole('button', { name: 'الشريط الجانبي' })).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    unmount();
    render(<App />);
    expect(screen.getByRole('complementary', { name: 'الشريط الجانبي' }).hasAttribute('data-rail')).toBe(true);
  });

  it('puts the brand, the navigation and the connection state inside one landmark (axe region, Task 9 M-3)', () => {
    render(<App />);
    const side = screen.getByRole('complementary', { name: 'الشريط الجانبي' });
    expect(side.querySelector('.brand')).not.toBeNull();
    expect(within(side).getByRole('navigation', { name: 'التنقل الرئيسي' })).toBeTruthy();
    expect(side.querySelector('.connection')).not.toBeNull();
  });

  it('shows no navigation on the pairing page: every item would lead back to it (Task 24)', async () => {
    go('/pair');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'الإقران' });
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByRole('complementary', { name: 'الشريط الجانبي' }).querySelector('.brand')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'القائمة' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'المزيد' })).toBeNull();
  });

  it('shows no header with «سؤال» on the pairing page: unpaired, it cannot answer (R-handover m-6)', async () => {
    go('/pair');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'الإقران' });
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('button', { name: 'سؤال' })).toBeNull();
  });

  // Updated for #71: the header now also carries the theme control on every page, so it stays on
  // /ask; what must not be there is the second «سؤال».
  it('shows no «سؤال» button above the question page itself: it would open the same thing twice (R-handover m-2)', async () => {
    go('/ask');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'سؤال' });
    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'سؤال' })).toBeNull();
  });

  it('marks the active item with aria-current="page", and only that one', async () => {
    go('/habits/water');
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' });
    const current = within(nav)
      .getAllByRole('link')
      .filter((a) => a.getAttribute('aria-current') === 'page');
    expect(current.map((a) => a.querySelector('.nav-label')?.textContent)).toEqual(['العادات']);
    await screen.findByRole('heading', { level: 1, name: 'تفاصيل العادة' });
  });

  // W18 L2 (H6): where the list does scroll (a window shorter than the compact panel needs), the current page
  // is never left out of view: it is scrolled in, by the least movement, on load and on every navigation.
  it('scrolls the current item into view with the least movement, on load and when the page changes', async () => {
    const calls: Array<{ label: string | null | undefined; arg: unknown }> = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions): void {
      calls.push({ label: this.querySelector('.nav-label')?.textContent, arg });
    };
    try {
      go('/goals');
      render(<App />);
      await waitFor(() => expect(calls.some((c) => c.label === 'الأهداف')).toBe(true));
      expect(calls.find((c) => c.label === 'الأهداف')?.arg).toEqual({ block: 'nearest' });
      calls.length = 0;
      await navigate('/review');
      await waitFor(() => expect(calls.some((c) => c.label === 'المراجعة')).toBe(true));
      expect(calls.every((c) => c.label !== 'الأهداف')).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('marks the home item active only on / itself', () => {
    render(<App />);
    expect(screen.getByRole('link', { name: 'الرئيسية' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'اليوم' }).getAttribute('aria-current')).toBeNull();
  });

  it('has the skip link to the main content as the first focusable element', () => {
    const { container } = render(<App />);
    const focusable = container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    expect(focusable[0]?.textContent).toBe('تخطي إلى المحتوى');
    expect(focusable[0]?.getAttribute('href')).toBe('#main');
    const main = screen.getByRole('main');
    expect(main.id).toBe('main');
    fireEvent.click(focusable[0] as HTMLElement);
    expect(document.activeElement).toBe(main);
  });

  it('renders the home page eagerly, with its heading', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeTruthy();
  });

  it('loads a lazy page on navigation, moves aria-current and focuses the page heading', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('link', { name: 'الأهداف' }));
    const heading = await screen.findByRole('heading', { level: 1, name: 'الأهداف' });
    expect(location.pathname).toBe('/goals');
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.getByRole('link', { name: 'الأهداف' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'الرئيسية' }).getAttribute('aria-current')).toBeNull();
  });

  it.each([
    ['/day', 'اليوم'],
    ['/day/morning', 'يومية الصباح'],
    ['/day/evening', 'يومية المساء'],
    ['/habits', 'العادات'],
    ['/habits/new', 'عادة جديدة'],
    ['/habits/water', 'تفاصيل العادة'],
    ['/habits/water/edit', 'تعديل العادة'],
    ['/tasks', 'المهام'],
    ['/goals', 'الأهداف'],
    ['/goals/G-00000001', 'تفاصيل الهدف'],
    ['/review', 'المراجعة'],
    ['/focus', 'التركيز'],
    ['/breath', 'التنفّس'],
    ['/meditate', 'التأمل'],
    ['/ask', 'سؤال'],
    ['/settings', 'الإعدادات'],
    ['/pair', 'الإقران'],
  ])('routes %s to its placeholder page %s', async (path, title) => {
    go(path);
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeTruthy();
  });

  it('shows a not-found page with a way home for an unknown path', async () => {
    go('/nowhere');
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'الصفحة غير موجودة' })).toBeTruthy();
    const home = within(screen.getByRole('main')).getByRole('link', { name: 'العودة إلى الرئيسية' });
    expect(home.getAttribute('href')).toBe('/');
  });

  it.each(['/nowhere', '/habits/a/b/c', '/day/noon', '/goals/G-00000001/extra', '/settings/extra'])(
    'marks no nav item current on not-found path %s (M-8)',
    async (path) => {
      go(path);
      render(<App />);
      expect(await screen.findByRole('heading', { level: 1, name: 'الصفحة غير موجودة' })).toBeTruthy();
      const nav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' });
      const current = within(nav)
        .getAllByRole('link')
        .filter((a) => a.getAttribute('aria-current') === 'page');
      expect(current).toEqual([]);
    },
  );

  it('sets document.title to "<page name> · يومي" on initial load and on navigation (M-1)', async () => {
    render(<App />);
    expect(document.title).toBe('الرئيسية · يومي');
    fireEvent.click(screen.getByRole('link', { name: 'الأهداف' }));
    await screen.findByRole('heading', { level: 1, name: 'الأهداف' });
    await waitFor(() => expect(document.title).toBe('الأهداف · يومي'));
  });

  it('follows the heading when a page renames it after its data came: the tab says the goal, not «تفاصيل الهدف» (R-handover m-18)', async () => {
    render(<App />);
    await waitFor(() => expect(document.title).toBe('الرئيسية · يومي'));
    const h1 = document.querySelector('#main h1') as HTMLElement;
    h1.textContent = 'الصحة الجسدية';
    await waitFor(() => expect(document.title).toBe('الصحة الجسدية · يومي'));
  });

  it('keeps focus on a control inside #main when moving from /day/morning to /day/evening (I-5)', async () => {
    go('/day/morning');
    render(<App />);
    const heading = await screen.findByRole('heading', { level: 1, name: 'يومية الصباح' });
    const main = screen.getByRole('main');
    const switcher = document.createElement('button');
    switcher.type = 'button';
    switcher.textContent = 'المساء';
    main.appendChild(switcher);
    switcher.focus();
    expect(document.activeElement).toBe(switcher);

    navigate('/day/evening');
    await waitFor(() => expect(location.pathname).toBe('/day/evening'));
    expect(document.activeElement).toBe(switcher);
    expect(document.activeElement).not.toBe(heading);
  });

  it('shows an Arabic error state with a retry that reloads the app when a lazy page chunk rejects (I-2)', async () => {
    const lazyPage = (appModule as { lazyPage?: (load: () => Promise<unknown>, onRetry?: () => void) => unknown }).lazyPage;
    expect(typeof lazyPage).toBe('function');
    let reloads = 0;
    const BrokenPage = lazyPage!(() => Promise.reject(new Error('Failed to fetch dynamically imported module')), () => {
      reloads += 1;
    }) as typeof HomePage;

    render(
      <LocationProvider>
        <AppShell>
          <Router onRouteChange={focusPageHeading}>
            <Route path="/" component={HomePage} />
            <Route path="/habits" component={BrokenPage} />
          </Router>
        </AppShell>
      </LocationProvider>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'العادات' }));
    const errorHeading = await screen.findByRole('heading', { level: 1, name: 'تعذّر التحميل' });
    expect(screen.queryByRole('heading', { level: 1, name: 'الرئيسية' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(errorHeading));

    const retry = within(screen.getByRole('main')).getByRole('button', { name: 'إعادة المحاولة' });
    fireEvent.click(retry);
    expect(reloads).toBe(1);
  });

  it('has the «سؤال» button in the header; it calls openAsk once', () => {
    const ask = countAsk();
    render(<App />);
    const header = screen.getByRole('banner');
    fireEvent.click(within(header).getByRole('button', { name: 'سؤال' }));
    expect(ask.count()).toBe(1);
    ask.stop();
  });

  it('G then A goes to /habits (codes, not keys: the Arabic layout gives ل then ش)', async () => {
    render(<App />);
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(document.body, { key: 'ش', code: 'KeyA' });
    expect(await screen.findByRole('heading', { level: 1, name: 'العادات' })).toBeTruthy();
    expect(location.pathname).toBe('/habits');
    expect(screen.getByRole('link', { name: 'العادات' }).getAttribute('aria-current')).toBe('page');
  });
});

// Navigation by size (D-106, W9): under 640px the bottom bar with the round «+»; 640 to 1199px the icon
// rail with labels; 1200px and up the side panel. Exactly one landmark «التنقل الرئيسي» per size.
const mainNav = (): HTMLElement => screen.getByRole('navigation', { name: 'التنقل الرئيسي' });

describe('navigation by size', () => {
  it.each([
    [639, 'bar'],
    [640, 'rail'],
    [1199, 'rail'],
    [1200, 'side'],
  ] as const)('at width %i the navigation is the %s, and there is exactly one «التنقل الرئيسي»', (width, kind) => {
    setWidth(width);
    render(<App />);
    expect(screen.getAllByRole('navigation', { name: 'التنقل الرئيسي' })).toHaveLength(1);
    const side = screen.queryByRole('complementary', { name: 'الشريط الجانبي' });
    if (kind === 'bar') {
      expect(side).toBeNull();
      expect(mainNav().classList.contains('bottom-bar')).toBe(true);
    } else {
      expect(side).not.toBeNull();
      expect(document.querySelector('.bottom-bar')).toBeNull();
      expect(side?.hasAttribute('data-rail')).toBe(kind === 'rail');
    }
  });

  it('at 1200 a collapse stored on this device gives the rail, as before', () => {
    setWidth(1200);
    localStorage.setItem('yawmi.rail', '1');
    render(<App />);
    expect(screen.getByRole('complementary', { name: 'الشريط الجانبي' }).hasAttribute('data-rail')).toBe(true);
  });

  it('the side panel has the groups with headings, the letters of the shortcuts, «تسجيل عادة» with N, and the foot', () => {
    setWidth(1440);
    render(<App />);
    const side = screen.getByRole('complementary', { name: 'الشريط الجانبي' });
    expect([...side.querySelectorAll('.nav-group-label')].map((h) => h.textContent)).toEqual(['يومي', 'الجلسات', 'التقدّم']);
    const nav = mainNav();
    expect(within(nav).getAllByRole('link').map((a) => a.textContent?.replace(/\s?[A-Z]( [A-Z])?$/, ''))).toEqual([
      'الرئيسية',
      'اليوم',
      'هذا الأسبوع',
      'التقويم',
      'التركيز',
      'التنفّس',
      'التأمل',
      'العادات',
      'المهام',
      'الأهداف',
      'المراجعة',
    ]);
    expect(within(nav).getByRole('link', { name: /الرئيسية/ }).querySelector('.nav-kbd')?.textContent).toBe('G H');
    const log = within(side).getByRole('button', { name: /تسجيل عادة/ });
    expect(log.getAttribute('aria-keyshortcuts')).toBe('N');
    expect(log.querySelector('.nav-kbd')?.textContent).toBe('N');
    const foot = side.querySelector('.sidebar-foot') as HTMLElement;
    expect(within(foot).getAllByRole('link').map((a) => a.textContent)).toEqual(['سؤال', 'الإعدادات']);
    expect(foot.querySelector('.connection')).not.toBeNull();
  });

  it('the rail has the same items with no headings, a list name per group, and labels', () => {
    setWidth(800);
    render(<App />);
    const nav = mainNav();
    expect(nav.querySelector('.nav-group-label')).toBeNull();
    expect(within(nav).getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual(['يومي', 'الجلسات', 'التقدّم']);
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'الرئيسية',
      'اليوم',
      'هذا الأسبوع',
      'التقويم',
      'التركيز',
      'التنفّس',
      'التأمل',
      'العادات',
      'المهام',
      'الأهداف',
      'المراجعة',
    ]);
    expect(screen.getByRole('button', { name: /تسجيل عادة/ })).toBeTruthy();
  });

  it('keeps the manual collapse of the side panel at 1200 and up, and shows no collapse button on the rail', () => {
    setWidth(1440);
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'الشريط الجانبي' }));
    expect(screen.getByRole('complementary', { name: 'الشريط الجانبي' }).hasAttribute('data-rail')).toBe(true);
    unmount();
    cleanup();
    setWidth(800);
    expect(readFileSync(join(resolve(import.meta.dirname, '..'), 'src/styles/layout.css'), 'utf8')).toMatch(
      /@media \(width >= 640px\) and \(width < 1200px\) \{\s*\.sidebar \.rail-button \{\s*display: none;/,
    );
  });
});

describe('the bottom bar (under 640px)', () => {
  beforeEach(() => setWidth(390));

  it('has four tabs in order and the round button «تسجيل سريع», no «المزيد»', () => {
    render(<App />);
    const bar = mainNav();
    const links = within(bar).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['الرئيسية', '/'],
      ['اليوم', '/day'],
      ['التقدّم', '/habits'],
      ['الجلسات', '/focus'],
    ]);
    expect(within(bar).getByRole('button', { name: 'تسجيل سريع' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'المزيد' })).toBeNull();
    expect(document.querySelector('.nav-sheet')).toBeNull();
  });

  it('marks «التقدّم» on a habit page, «اليوم» on the day, «الجلسات» on the focus, and nothing on /ask', async () => {
    go('/habits/abc');
    render(<App />);
    expect(within(mainNav()).getByRole('link', { name: 'التقدّم' }).getAttribute('aria-current')).toBe('page');
    await screen.findByRole('heading', { level: 1 });
    cleanup();
    go('/ask');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'سؤال' });
    expect(within(mainNav()).getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page')).toHaveLength(0);
  });

  it('keeps the brand in the header with one capsule: «سؤال», the connection state and the settings', () => {
    render(<App />);
    const header = screen.getByRole('banner');
    expect(header.querySelector('.brand')?.textContent).toBe('يومي');
    const capsule = header.querySelector('.phone-capsule') as HTMLElement;
    expect(within(capsule).getByRole('button', { name: 'سؤال' })).toBeTruthy();
    expect(within(capsule).getByRole('status').textContent).toContain('متصل');
    expect(within(capsule).getByRole('link', { name: 'الإعدادات' }).getAttribute('href')).toBe('/settings');
  });

  it('keeps the theme control in the phone header, as main renders it: three radios beside the capsule', () => {
    render(<App />);
    const header = screen.getByRole('banner');
    const theme = within(header).getByRole('radiogroup', { name: 'المظهر' });
    expect(within(theme).getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(['تلقائي', 'فاتح', 'داكن']);
    // beside the capsule, not inside it
    expect(header.querySelector('.phone-capsule')?.contains(theme)).toBe(false);
    expect(header.querySelector('.topbar-tools')?.contains(theme)).toBe(true);
  });

  it('shows no bottom bar on the pairing page', async () => {
    render(<App />);
    cleanupAndPair();
    await screen.findByRole('heading', { level: 1, name: 'الإقران' });
    expect(screen.queryByRole('navigation', { name: 'التنقل الرئيسي' })).toBeNull();
    expect(document.querySelector('.brand')).not.toBeNull();
  });
});

describe('the section switch (phone)', () => {
  beforeEach(() => setWidth(390));
  const switchOf = (name: string): HTMLElement => screen.getByRole('navigation', { name });

  it('on /review shows العادات · المهام · الأهداف · المراجعة with aria-current on المراجعة', async () => {
    go('/review');
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    const links = within(switchOf('أقسام التقدّم')).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['العادات', 'المهام', 'الأهداف', 'المراجعة']);
    expect(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual(['المراجعة']);
    // inside <main>, above the page
    expect(screen.getByRole('main').contains(switchOf('أقسام التقدّم'))).toBe(true);
  });

  it('on /focus shows التركيز · التنفّس · التأمل', async () => {
    go('/focus');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'التركيز' });
    const links = within(switchOf('أقسام الجلسات')).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['التركيز', 'التنفّس', 'التأمل']);
  });

  // W12 fix round 1 (MUST): on a phone the calendar is reached from the day tab's switch.
  // V2-P4 (D-158 م3): «هذا الأسبوع» joins the switch between them.
  it('on /calendar shows اليوم · هذا الأسبوع · التقويم with aria-current on التقويم, and the link leads to /calendar from /day', async () => {
    go('/calendar');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'التقويم' });
    const links = within(switchOf('أقسام يومي')).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['اليوم', 'هذا الأسبوع', 'التقويم']);
    expect(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual(['التقويم']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/day', '/week', '/calendar']);
    expect(screen.getByRole('main').contains(switchOf('أقسام يومي'))).toBe(true);
  });

  it('on /day shows the same switch with aria-current on اليوم', async () => {
    go('/day');
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    const links = within(switchOf('أقسام يومي')).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['اليوم', 'هذا الأسبوع', 'التقويم']);
    expect(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual(['اليوم']);
  });

  it.each(['/', '/ask', '/settings'])('on %s there is no switch', async (path) => {
    go(path);
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    expect(document.querySelector('.section-switch')).toBeNull();
  });

  it('is not drawn on a tablet or a desktop (the rail and the side panel hold the pages)', async () => {
    setWidth(800);
    go('/review');
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    expect(document.querySelector('.section-switch')).toBeNull();
  });

  it('gives each segment 44px or more and lets the labels wrap, not clip (layout.css)', () => {
    const css = readFileSync(join(resolve(import.meta.dirname, '..'), 'src/styles/layout.css'), 'utf8');
    expect(/\.section-switch a \{([^}]*)\}/.exec(css)?.[1]).toMatch(/min-block-size: var\(--hit\)/);
  });
});

describe('the label «سؤال»', () => {
  it.each([390, 768, 1440])('is «سؤال» and never «اسأل» at %i', (width) => {
    setWidth(width);
    const { container } = render(<App />);
    expect(screen.getAllByRole('button', { name: 'سؤال' }).length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain('اسأل');
    expect(container.querySelector('[aria-label*="اسأل"]')).toBeNull();
  });
});

describe('the focus rebinding', () => {
  it('the sidebar, the bottom bar and the notice rebind the ring to their own colour', () => {
    const css = readFileSync(join(resolve(import.meta.dirname, '..'), 'src/styles/layout.css'), 'utf8');
    const rule = /([^{}]+)\{[^{}]*--c-focus:\s*var\(--c-side-focus\)[^{}]*\}/.exec(css)?.[1] ?? '';
    for (const surface of ['.sidebar', '.bottom-bar']) expect(rule).toContain(surface);
  });
});

function cleanupAndPair(): void {
  cleanup();
  go('/pair');
  render(<App />);
}

describe('installShortcuts (lib/keys.ts)', () => {
  let dispose: () => void = () => undefined;
  let ask: ReturnType<typeof countAsk>;

  beforeEach(() => {
    dispose = installShortcuts();
    ask = countAsk();
  });

  afterEach(() => {
    dispose();
    ask.stop();
  });

  it('Ctrl with KeyK calls openAsk once on the Arabic layout (key is ن)', () => {
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'ن', code: 'KeyK' });
    expect(ask.count()).toBe(1);
  });

  it('Meta with KeyK does the same (macOS)', () => {
    fireEvent.keyDown(document.body, { metaKey: true, key: 'ن', code: 'KeyK' });
    expect(ask.count()).toBe(1);
  });

  it('Ctrl+K works from inside a field too, and stops the browser default', () => {
    render(<input aria-label="حقل" />);
    const event = new KeyboardEvent('keydown', {
      ctrlKey: true,
      key: 'ن',
      code: 'KeyK',
      bubbles: true,
      cancelable: true,
    });
    screen.getByRole('textbox', { name: 'حقل' }).dispatchEvent(event);
    expect(ask.count()).toBe(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('K without Ctrl or Meta does nothing', () => {
    fireEvent.keyDown(document.body, { key: 'ن', code: 'KeyK' });
    expect(ask.count()).toBe(0);
  });

  it('Slash outside a field calls openAsk once (key is ظ)', () => {
    fireEvent.keyDown(document.body, { key: 'ظ', code: 'Slash' });
    expect(ask.count()).toBe(1);
  });

  it.each([
    ['input', () => <input aria-label="حقل" />],
    ['textarea', () => <textarea aria-label="حقل" />],
    [
      'select',
      () => (
        <select aria-label="حقل">
          <option>أ</option>
        </select>
      ),
    ],
    ['contenteditable', () => <div aria-label="حقل" contentEditable tabIndex={0} />],
    ['role="textbox"', () => <div role="textbox" aria-label="حقل" tabIndex={0} />],
    ['role="combobox"', () => <div role="combobox" aria-label="حقل" tabIndex={0} />],
    ['role="searchbox"', () => <div role="searchbox" aria-label="حقل" tabIndex={0} />],
  ])('Slash and G-sequence inside a %s are ignored as text entry (M-4)', (_name, field) => {
    go('/settings');
    const { container } = render(field());
    const el = container.firstElementChild as HTMLElement;
    fireEvent.keyDown(el, { key: 'ظ', code: 'Slash' });
    expect(ask.count()).toBe(0);
    fireEvent.keyDown(el, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(el, { key: 'ش', code: 'KeyA' });
    expect(location.pathname).toBe('/settings');
  });

  it('ignores auto-repeat keydown events (M-2)', () => {
    go('/settings');
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'ن', code: 'KeyK', repeat: true });
    fireEvent.keyDown(document.body, { key: 'ظ', code: 'Slash', repeat: true });
    expect(ask.count()).toBe(0);
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG', repeat: true });
    fireEvent.keyDown(document.body, { key: 'ش', code: 'KeyA' });
    expect(location.pathname).toBe('/settings');
  });

  it('a modified key cancels the G sequence (M-3)', () => {
    go('/settings');
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'ش', code: 'KeyA' });
    fireEvent.keyDown(document.body, { key: 'ش', code: 'KeyA' });
    expect(location.pathname).toBe('/settings');

    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(document.body, { shiftKey: true, key: 'ش', code: 'KeyA' });
    fireEvent.keyDown(document.body, { key: 'ش', code: 'KeyA' });
    expect(location.pathname).toBe('/settings');
  });

  it('matches by code: a Latin k on another key and a / on the keypad do nothing', () => {
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'k', code: 'KeyL' });
    fireEvent.keyDown(document.body, { key: '/', code: 'NumpadDivide' });
    expect(ask.count()).toBe(0);
  });

  it.each([
    ['KeyH', '/'],
    ['KeyD', '/day'],
    ['KeyA', '/habits'],
    ['KeyT', '/tasks'],
    ['KeyO', '/goals'],
    ['KeyC', '/calendar'],
    ['KeyW', '/week'],
  ])('G then %s navigates to %s', (code, path) => {
    go('/settings');
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(document.body, { key: 'x', code });
    expect(location.pathname).toBe(path);
  });

  it('a letter without a preceding G does not navigate, and G inside a field is ignored', () => {
    go('/settings');
    fireEvent.keyDown(document.body, { key: 'ش', code: 'KeyA' });
    expect(location.pathname).toBe('/settings');
    const { container } = render(<input aria-label="حقل" />);
    const input = container.firstElementChild as HTMLElement;
    fireEvent.keyDown(input, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(input, { key: 'ش', code: 'KeyA' });
    expect(location.pathname).toBe('/settings');
  });

  // R-handover m-6: the shortcuts worked on /pair (where «سؤال» cannot answer) and behind an open
  // modal (G then H moved the page under a confirmation dialog).
  it('does nothing on the pairing page', () => {
    go('/pair');
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'ن', code: 'KeyK' });
    fireEvent.keyDown(document.body, { key: 'ظ', code: 'Slash' });
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(document.body, { key: 'ا', code: 'KeyH' });
    expect(ask.count()).toBe(0);
    expect(location.pathname).toBe('/pair');
  });

  it('does nothing while a modal dialog is open: no navigation behind it, no «سؤال» over it', () => {
    go('/settings');
    render(
      <div class="layer">
        <dialog open class="dialog" aria-modal="true" aria-label="تأكيد" />
      </div>,
    );
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(document.body, { key: 'ا', code: 'KeyH' });
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'ن', code: 'KeyK' });
    fireEvent.keyDown(document.body, { key: 'ظ', code: 'Slash' });
    expect(location.pathname).toBe('/settings');
    expect(ask.count()).toBe(0);
  });

  it('inside the open «سؤال» drawer only Ctrl+K still works (it brings the focus back to the question)', () => {
    go('/settings');
    render(
      <div class="layer layer-drawer">
        <dialog open class="drawer" aria-modal="true" aria-label="سؤال" />
      </div>,
    );
    fireEvent.keyDown(document.body, { key: 'ل', code: 'KeyG' });
    fireEvent.keyDown(document.body, { key: 'ا', code: 'KeyH' });
    expect(location.pathname).toBe('/settings');
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'ن', code: 'KeyK' });
    expect(ask.count()).toBe(1);
  });

  it('dispose removes the listener', () => {
    dispose();
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'ن', code: 'KeyK' });
    expect(ask.count()).toBe(0);
  });
});

describe('ask controller', () => {
  it('openAsk notifies every subscriber; the returned function unsubscribes', () => {
    const a = countAsk();
    const b = countAsk();
    openAsk();
    b.stop();
    openAsk();
    expect([a.count(), b.count()]).toEqual([2, 1]);
    a.stop();
  });

  it('with no subscriber (the panel arrives in task 20) openAsk opens the /ask page', () => {
    go('/goals');
    openAsk();
    expect(location.pathname).toBe('/ask');
  });
});

describe('OfflineNote', () => {
  it('draws the sentence only while offline, and not as a second live region', () => {
    render(<OfflineNote />);
    expect(document.querySelector('.topbar-offline')).toBeNull();
    fireEvent(window, new Event('offline'));
    const note = document.querySelector('.topbar-offline') as HTMLElement;
    expect(note.textContent).toBe('تُحفظ التسجيلات على الجهاز وتُرسل عند عودة الاتصال.');
    // the live region of ConnectionStatus already says it to a screen reader
    expect(note.getAttribute('aria-hidden')).toBe('true');
    fireEvent(window, new Event('online'));
    expect(document.querySelector('.topbar-offline')).toBeNull();
  });

  // Nielsen 1: under 640px there is no rail and the capsule holds a dot (under 380px not even the word), so
  // offline is said in a row of the header: the word and what it means, visible, not read aloud a second time.
  it('on a phone the header carries a visible row «بلا اتصال · …» while offline, and none while online', () => {
    render(<TopBar narrow ask path="/" />);
    expect(document.querySelector('.topbar-phone .topbar-offline')).toBeNull();
    fireEvent(window, new Event('offline'));
    const row = document.querySelector('.topbar-phone .topbar-offline') as HTMLElement;
    expect(row.textContent).toBe('بلا اتصال · تُحفظ التسجيلات على الجهاز وتُرسل عند عودة الاتصال.');
    expect(row.getAttribute('aria-hidden')).toBe('true');
    fireEvent(window, new Event('online'));
    expect(document.querySelector('.topbar-phone .topbar-offline')).toBeNull();
  });
});

describe('ConnectionStatus', () => {
  it('announces the connection state politely and follows online/offline events', () => {
    render(<ConnectionStatus />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('متصل');
    fireEvent(window, new Event('offline'));
    expect(status.textContent).toContain('بلا اتصال');
    expect(status.textContent).toContain('تُحفظ التسجيلات على الجهاز');
    fireEvent(window, new Event('online'));
    expect(status.textContent).toContain('متصل');
    expect(status.textContent).not.toContain('بلا اتصال');
  });
});

describe('UpdatePrompt', () => {
  it('mounts an empty polite status live region when needRefresh is false, then fills it when true (M-6)', () => {
    let updates = 0;
    const { rerender } = render(<UpdatePrompt needRefresh={false} onUpdate={() => (updates += 1)} />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe('');
    expect(within(status).queryByRole('button')).toBeNull();

    rerender(<UpdatePrompt needRefresh onUpdate={() => (updates += 1)} />);
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toContain('نسخة جديدة متاحة');
    fireEvent.click(within(status).getByRole('button', { name: 'تحديث الآن' }));
    expect(updates).toBe(1);
  });

  it('says a new version is available and updates on «تحديث الآن»', () => {
    let updates = 0;
    render(<UpdatePrompt needRefresh onUpdate={() => (updates += 1)} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('نسخة جديدة متاحة');
    fireEvent.click(within(status).getByRole('button', { name: 'تحديث الآن' }));
    expect(updates).toBe(1);
  });
});

describe('layout.css rules (I-3, M-9, M-10)', () => {
  const css = readFileSync(join(resolve(import.meta.dirname, '..'), 'src/styles/layout.css'), 'utf8');
  const tokens = readFileSync(join(resolve(import.meta.dirname, '..'), 'src/styles/tokens.css'), 'utf8');

  it('makes .sidebar-nav the scroll container so the sidebar foot never scrolls away (I-3)', () => {
    const navBlock = /\.sidebar-nav\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(navBlock).toMatch(/min-block-size:\s*0/);
    expect(navBlock).toMatch(/overflow-y:\s*auto/);
    const sidebarBlock = /\.sidebar\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(sidebarBlock).not.toMatch(/overflow-y:\s*auto/);
  });

  const narrow = (): string => {
    const at = css.indexOf('@media (width < 640px) {');
    expect(at).toBeGreaterThan(-1);
    let depth = 0;
    for (let i = css.indexOf('{', at); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') depth -= 1;
      if (depth === 0) return css.slice(at, i);
    }
    return '';
  };

  // Review of #72, M2 (replaced for D-106: the bottom bar starts at 640px): on /pair the bar of the name took half the free height.
  it('under 640px the shell rows are auto then 1fr, so the pairing bar keeps its own height', () => {
    expect(narrow()).toMatch(/\.shell\s*\{[^}]*grid-template-rows:\s*auto 1fr;/);
  });

  // Review of #72, M3 (WCAG 2.2 Focus Not Obscured): a control the keyboard reaches is scrolled clear of the fixed bottom bar, with the safe area.
  it('under 640px the document keeps the height of the bottom bar free when it scrolls to a focused control', () => {
    expect(narrow()).toMatch(/html\s*\{[^}]*scroll-padding-block-end:\s*calc\([^;]*64px[^;]*env\(safe-area-inset-bottom\)[^;]*\);/);
  });

  // Review of #72, SHOULD 1: while a notice shows, the narrow page ends above the notice, not under it.
  it('under 640px the page ends above the bottom bar and the toast while one shows', () => {
    expect(narrow()).toMatch(/\.shell\[data-layout='narrow'\] \.page:has\(\.toast\)\s*\{[^}]*padding-block-end:\s*calc\([^;]*64px[^;]*var\(--sp-8\)[^;]*\);/);
  });

  // Review of #72, SHOULD 3: the ring is 3px with a 2px gap; the gutter of the scroller must hold it.
  it('the sidebar nav scroller has a gutter of at least 5px, so the ring is never cut', () => {
    const navBlock = /\.sidebar-nav\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    const pad = /(?:^|;)\s*padding:\s*(\d+)px;/.exec(navBlock)?.[1];
    expect(Number(pad)).toBeGreaterThanOrEqual(5);
    expect(navBlock).toContain(`margin: -${pad}px;`);
  });

  // Review of #72, SHOULD 2: offline is a hollow ring, not only another colour.
  it('the offline dot changes shape as well as colour', () => {
    const offline = /\.connection\[data-state='offline'\] \.connection-dot\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(offline).toMatch(/background:\s*transparent/);
    expect(offline).toMatch(/border:\s*2px solid var\(--c-amber\)/);
  });

  // The smallest text of the shell is 12px (the approved mock's floor): Arabic letterforms at 11px are hard to read,
  // and the rail is the only navigation from 640 to 1199px.
  it('sets the rail labels and the key chips at 12px, not 11px', () => {
    const small = /--fs-small:\s*12px/.test(tokens);
    expect(small).toBe(true);
    expect(/\.nav-kbd\s*\{[^}]*font-size:\s*var\(--fs-small\)/.test(css)).toBe(true);
    expect(/\.sidebar\[data-rail\] \.nav-link\s*\{[^}]*font-size:\s*var\(--fs-small\)/.test(css)).toBe(true);
    expect(css).not.toMatch(/var\(--fs-min\)/);
  });

  // WCAG 1.4.1: the rail says the state in a word under the dot (12px), not by a small change of shape alone.
  it('keeps the connection word visible in the rail, under the dot (only the sentence stays for assistive technology)', () => {
    const clipped = /\.sidebar\[data-rail\] :is\(([^)]*)\)\s*\{/.exec(css)?.[1] ?? '';
    expect(clipped).toContain('.connection-note');
    expect(clipped).not.toContain('.connection-label');
    const foot = /\.sidebar\[data-rail\] \.sidebar-foot \.connection\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(foot).toMatch(/font-size:\s*var\(--fs-small\)/);
    expect(foot).toMatch(/grid-template-columns:\s*1fr/);
  });

  // The reassurance sentence has no room in an 80px rail: the header says it, while the rail is on.
  it('the header shows the reassurance sentence while offline, only beside a rail', () => {
    expect(/\.topbar-offline\s*\{[^}]*display:\s*none/.test(css)).toBe(true);
    expect(/\.shell:has\(> \.sidebar\[data-rail\]\) \.topbar-offline\s*\{[^}]*display:\s*block/.test(css)).toBe(true);
  });

  // On a phone the row is the whole width under the capsule, so 320px reads it without the capsule growing.
  it('on a phone the offline row takes its own line of the header', () => {
    expect(/\.topbar-phone\s*\{[^}]*flex-wrap:\s*wrap/.test(css)).toBe(true);
    const row = /\.topbar-phone \.topbar-offline\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(row).toMatch(/display:\s*block/);
    expect(row).toMatch(/flex-basis:\s*100%/);
  });

  it('gives .not-found-link inline padding so the focus ring does not touch the letters (M-9)', () => {
    const linkBlock = /\.not-found-link\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(linkBlock).toMatch(/padding-inline:\s*var\(--sp-2\)/);
  });

  it('scopes the programmatic focus outline rule to #main and #main h1 (M-10)', () => {
    expect(css).not.toMatch(/(?:^|\n)\s*\[tabindex=['"]-1['"]\]:focus\s*\{/);
    expect(css).toMatch(/#main(?:\[tabindex=['"]-1['"]\])?:focus,\s*#main h1(?:\[tabindex=['"]-1['"]\])?:focus\s*\{\s*outline:\s*none;/);
  });
});
