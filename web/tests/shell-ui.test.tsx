// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider, Route, Router } from 'preact-iso';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as appModule from '../src/app';
import { App } from '../src/app';
import { onAskOpen, openAsk } from '../src/ask/controller';
import { navigate } from '../src/lib/navigate';
import HomePage from '../src/pages/home';
import { AppShell, focusPageHeading } from '../src/shell/AppShell';
import { ConnectionStatus, OfflineNote } from '../src/shell/ConnectionStatus';
import { TopBar } from '../src/shell/TopBar';
import { UpdatePrompt } from '../src/shell/UpdatePrompt';
import { Toast } from '../src/ui/Toast';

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
    await screen.findByRole('heading', { level: 1, name: 'مساعد يومي' });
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
    ['/habits/first', 'العادة الأولى'],
    ['/habits/water', 'تفاصيل العادة'],
    ['/habits/water/edit', 'تعديل العادة'],
    ['/tasks', 'المهام'],
    ['/goals', 'الأهداف'],
    ['/goals/G-00000001', 'تفاصيل الهدف'],
    ['/review', 'المراجعة'],
    ['/focus', 'التركيز'],
    ['/breath', 'التنفّس'],
    ['/meditate', 'التأمل'],
    ['/ask', 'مساعد يومي'],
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

  const LINKS = [
    'الرئيسية',
    'اليوم',
    'هذا الأسبوع',
    'التقويم',
    'المهام',
    'العادات',
    'الأهداف',
    'المراجعة',
    'الجلسات',
    'رسالتي ورؤيتي',
  ];

  it('the side panel has the groups with headings, «الجلسات» as ONE item, and the settings pinned in the foot, with no key named anywhere', () => {
    setWidth(1440);
    render(<App />);
    const side = screen.getByRole('complementary', { name: 'الشريط الجانبي' });
    expect([...side.querySelectorAll('.nav-group-label')].map((h) => h.textContent)).toEqual(['يومي', 'التقدّم']);
    const nav = mainNav();
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(LINKS);
    // focus, breath and meditation are one item (D-171 #13)
    expect(within(nav).getByRole('link', { name: 'الجلسات' }).getAttribute('href')).toBe('/focus');
    for (const word of ['التركيز', 'التنفّس', 'التأمل']) expect(within(nav).queryByRole('link', { name: word })).toBeNull();
    // no letters beside an item, no shortcut on any element, no quick-log button in the panel (D-171)
    expect(side.querySelector('.nav-kbd, kbd, [aria-keyshortcuts]')).toBeNull();
    expect(within(side).queryByRole('button', { name: /تسجيل عادة/ })).toBeNull();
    // the foot holds the settings (a link) and the connection, outside the scrolling nav
    const foot = side.querySelector('.sidebar-foot') as HTMLElement;
    expect(within(foot).getAllByRole('link').map((a) => a.textContent)).toEqual(['الإعدادات']);
    expect(foot.querySelector('.connection')).not.toBeNull();
    expect(nav.contains(foot)).toBe(false);
  });

  it('the rail has the same items with no headings, a list name per group, and a tip for each', () => {
    setWidth(800);
    render(<App />);
    const nav = mainNav();
    expect(nav.querySelector('.nav-group-label')).toBeNull();
    expect(within(nav).getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual(['يومي', 'التقدّم', 'المزيد']);
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(LINKS);
    for (const a of within(nav).getAllByRole('link')) expect(a.getAttribute('title'), a.textContent ?? '').toBe(a.textContent);
    expect(screen.queryByRole('button', { name: /تسجيل عادة/ })).toBeNull();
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

  it('has four tabs in order and the round button «إضافة سريعة», no «المزيد»', () => {
    render(<App />);
    const bar = mainNav();
    const links = within(bar).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['الرئيسية', '/'],
      ['اليوم', '/day'],
      ['التقدّم', '/habits'],
      ['الجلسات', '/focus'],
    ]);
    expect(within(bar).getByRole('button', { name: 'إضافة سريعة' })).toBeTruthy();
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
    await screen.findByRole('heading', { level: 1, name: 'مساعد يومي' });
    expect(within(mainNav()).getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page')).toHaveLength(0);
  });

  it('shows the mark and the name of the page in the header, with ONE capsule: search, the favorites, «سؤال», the connection state and the settings', () => {
    render(<App />);
    const header = screen.getByRole('banner');
    expect(header.querySelector('.brand-mark')).not.toBeNull();
    expect(header.querySelector('.topbar-title')?.textContent).toBe('الرئيسية');
    const capsule = header.querySelector('.phone-capsule') as HTMLElement;
    expect(within(capsule).getByRole('button', { name: 'فتح البحث' })).toBeTruthy();
    expect(within(capsule).getByRole('button', { name: 'المفضلة' })).toBeTruthy();
    expect(within(capsule).getByRole('button', { name: 'سؤال' })).toBeTruthy();
    expect(within(capsule).getByRole('status').textContent).toContain('متصل');
    expect(within(capsule).getByRole('link', { name: 'الإعدادات' }).getAttribute('href')).toBe('/settings');
  });

  it('has no theme control in the phone header (it is in Settings, D-172)', () => {
    render(<App />);
    const header = screen.getByRole('banner');
    expect(within(header).queryByRole('radiogroup', { name: 'المظهر' })).toBeNull();
    expect(header.querySelector('.theme-toggle, .theme-option')).toBeNull();
  });

  it('has exactly ONE round floating button at 390px: the quick add, beside the tabs and never stacked over them', () => {
    render(<App />);
    const round = [...document.querySelectorAll<HTMLElement>('.bar-plus, .quick-fab, .fab, .quick-btn')];
    expect(round.map((el) => el.className)).toEqual(['bar-plus']);
    expect(round[0]?.getAttribute('aria-label')).toBe('إضافة سريعة');
    // it is a sibling of the tabs inside the bar, not a second fixed element over the page
    expect(round[0]?.closest('.bottom-bar')).not.toBeNull();
    expect(round[0]?.parentElement?.parentElement).toBe(document.querySelector('.bottom-bar'));
    expect(document.querySelector('.quick-rail')).toBeNull();
    // the search button of the capsule opens the search, not the quick log
    expect(document.querySelectorAll('[data-quick-log-opener]')).toHaveLength(1);
  });

  it('the round button offers the three quick adds of the prototype: log a habit, a task, an appointment', () => {
    render(<App />);
    const plus = within(mainNav()).getByRole('button', { name: 'إضافة سريعة' });
    expect(plus.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(plus);
    expect(plus.getAttribute('aria-expanded')).toBe('true');
    const menu = screen.getByRole('menu', { name: 'جديد' });
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((el) => [el.textContent, el.getAttribute('href')])).toEqual([
      ['مهمة', '/tasks?new=1'],
      ['موعد', '/calendar?new=event'],
      ['تسجيل عادة', null],
    ]);
    // the menu opens over the button, inside the bar's own stacking
    expect(menu.classList.contains('pop-up')).toBe(true);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(plus);
  });

  it('choosing «موعد» leaves the focus on the button, so the dialog it opens can give it back; the focus leaving the menu closes it', () => {
    render(<App />);
    const plus = within(mainNav()).getByRole('button', { name: 'إضافة سريعة' });
    fireEvent.click(plus);
    const appointment = within(screen.getByRole('menu')).getByRole('menuitem', { name: 'موعد' });
    appointment.focus();
    fireEvent.click(appointment);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(plus);
    // Tab leaves the menu and closes it
    fireEvent.click(plus);
    const first = within(screen.getByRole('menu')).getAllByRole('menuitem')[0] as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
    // focus moving to another control of the page closes it too
    fireEvent.click(plus);
    const other = within(screen.getByRole('banner')).getByRole('button', { name: 'فتح البحث' });
    fireEvent.focusOut(within(screen.getByRole('menu')).getAllByRole('menuitem')[0] as HTMLElement, { relatedTarget: other });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('has a visible favorites entry in the capsule that opens the same sheet as the side panel (all the favorites)', async () => {
    render(<App />);
    const capsule = document.querySelector('.phone-capsule') as HTMLElement;
    fireEvent.click(within(capsule).getByRole('button', { name: 'المفضلة' }));
    const sheet = await screen.findByRole('dialog', { name: /المفضلة/ });
    expect(sheet.querySelector('.fav-sheet')).not.toBeNull();
    expect(within(sheet).getByText(/تُحفظ حتى/)).toBeTruthy();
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

  it('on /review shows المهام · العادات · الأهداف · المراجعة with aria-current on المراجعة', async () => {
    go('/review');
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    const links = within(switchOf('أقسام التقدّم')).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['المهام', 'العادات', 'الأهداف', 'المراجعة']);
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

  it('is not drawn on a tablet or a desktop for «اليوم» and «التقدّم» (the rail and the side panel hold the pages)', async () => {
    setWidth(800);
    go('/review');
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    expect(document.querySelector('.section-switch')).toBeNull();
  });

  it('is drawn on every screen for «الجلسات»: the menu holds the three as one item, so this is the way to breath and meditation', async () => {
    for (const width of [800, 1440]) {
      cleanup();
      setWidth(width);
      go('/breath');
      render(<App />);
      await screen.findByRole('heading', { level: 1 });
      const links = within(switchOf('أقسام الجلسات')).getAllByRole('link');
      expect(links.map((a) => a.textContent), String(width)).toEqual(['التركيز', 'التنفّس', 'التأمل']);
      expect(links.filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)).toEqual(['التنفّس']);
    }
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

// D-171: there is no keyboard shortcut in the app. Each key the old handler took is sent, with BOTH `key` and `code`
// (the old one matched `code`: KeyG, KeyK, Slash), to the document and to the body, with the shell fully mounted;
// nothing may move, open or ask.
describe('no keyboard shortcut (D-171)', () => {
  const KEYS: readonly [string, KeyboardEventInit][] = [
    ['g', { key: 'g', code: 'KeyG' }],
    ['h', { key: 'h', code: 'KeyH' }],
    ['a', { key: 'a', code: 'KeyA' }],
    ['t', { key: 't', code: 'KeyT' }],
    ['n', { key: 'n', code: 'KeyN' }],
    ['Ctrl+K', { key: 'k', code: 'KeyK', ctrlKey: true }],
    ['Meta+K', { key: 'k', code: 'KeyK', metaKey: true }],
    ['Ctrl+J', { key: 'j', code: 'KeyJ', ctrlKey: true }],
    ['Alt+Z', { key: 'z', code: 'KeyZ', altKey: true }],
    ['?', { key: '?', code: 'Slash', shiftKey: true }],
    ['/', { key: '/', code: 'Slash' }],
    ['Arabic g-h (ل then ا)', { key: 'ل', code: 'KeyG' }],
  ];

  /** One key press, cancelable, to `target`: whether anything consumed it (called preventDefault). */
  const press = (target: EventTarget, init: KeyboardEventInit): boolean => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    target.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init }));
    return event.defaultPrevented;
  };

  it('sending g then h, n, Ctrl+K, Ctrl+J, Alt+Z and ? changes nothing and consumes none of them', async () => {
    const ask = countAsk();
    const { container } = render(<App />);
    await screen.findByRole('heading', { level: 1 });
    const before = container.innerHTML;
    const link = screen.getAllByRole('link')[0] as HTMLElement;
    link.focus();
    const consumed: string[] = [];
    for (const target of [document, document.body, link]) {
      press(target, { key: 'g', code: 'KeyG' });
      press(target, { key: 'h', code: 'KeyH' });
      for (const [name, init] of KEYS) if (press(target, init)) consumed.push(name);
    }
    // not consumed: no handler took a key, so the browser's own meaning of it (find, save, the page's own) is intact
    expect(consumed).toEqual([]);
    expect(location.pathname).toBe('/');
    expect(ask.count()).toBe(0);
    expect(document.querySelector('dialog, [role="dialog"], .quick-pop, .quick-sheet, .layer')).toBeNull();
    expect(container.innerHTML).toBe(before);
    ask.stop();
  });

  it('g then h from a page that is not the home (the tasks) does not go home', async () => {
    go('/tasks');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'المهام' });
    for (const target of [document, document.body]) {
      expect(press(target, { key: 'g', code: 'KeyG' })).toBe(false);
      expect(press(target, { key: 'h', code: 'KeyH' })).toBe(false);
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(location.pathname).toBe('/tasks');
    expect(screen.getByRole('heading', { level: 1, name: 'المهام' })).toBeTruthy();
  });

  it('Alt+Z with a note that offers «تراجع» on the screen does not undo it', async () => {
    let undone = 0;
    const Noted = () => (
      <div>
        <h1>الرئيسية</h1>
        <Toast
          message="سُجّل: إطفاء الشاشات"
          action={{
            label: 'تراجع',
            onAction: () => {
              undone += 1;
            },
          }}
        />
      </div>
    );
    render(
      <LocationProvider>
        <AppShell>
          <Router>
            <Route path="/" component={Noted} />
            <Route path="/elsewhere" component={Noted} />
          </Router>
        </AppShell>
      </LocationProvider>,
    );
    await screen.findByRole('button', { name: 'تراجع' });
    for (const target of [document, document.body]) {
      expect(press(target, { key: 'z', code: 'KeyZ', altKey: true })).toBe(false);
      expect(press(target, { key: 'z', code: 'KeyZ', ctrlKey: true })).toBe(false);
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(undone).toBe(0);
    expect(screen.getByText('سُجّل: إطفاء الشاشات')).toBeTruthy();
    // the button is the way, and it is a button
    fireEvent.click(screen.getByRole('button', { name: 'تراجع' }));
    expect(undone).toBe(1);
  });

  it('g then a does not go to /habits, as it did before D-171', async () => {
    render(<App />);
    await screen.findByRole('heading', { level: 1 });
    fireEvent.keyDown(document.body, { key: 'g', code: 'KeyG' });
    fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(location.pathname).toBe('/');
  });

  it('shows no quick rail, no shortcuts dialog, no shortcut hint and no key chip, at any width', () => {
    for (const width of [390, 800, 1440]) {
      cleanup();
      setWidth(width);
      render(<App />);
      expect(document.querySelector('.quick-rail, .quick-fab, .quick-customize, .quick-btn, .sc-keys, .nav-kbd, .ask-kbd, kbd'), String(width)).toBeNull();
      expect(document.querySelector('[aria-keyshortcuts]'), String(width)).toBeNull();
      expect(screen.queryByRole('button', { name: /اختصارات/ }), String(width)).toBeNull();
      expect(screen.queryByRole('link', { name: /اختصارات/ }), String(width)).toBeNull();
    }
  });

  it('opens search, «سؤال» and the quick add with visible buttons instead', async () => {
    setWidth(1440);
    const ask = countAsk();
    render(<App />);
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('searchbox')).toBeTruthy();
    fireEvent.click(within(header).getByRole('button', { name: 'سؤال' }));
    expect(ask.count()).toBe(1);
    fireEvent.click(within(header).getByRole('button', { name: 'جديد' }));
    expect(within(header).getByRole('menuitem', { name: 'مهمة' }).getAttribute('href')).toBe('/tasks?new=1');
    expect(within(header).getByRole('menuitem', { name: 'موعد' }).getAttribute('href')).toBe('/calendar?new=event');
    expect(within(header).getByRole('menuitem', { name: 'تسجيل عادة' })).toBeTruthy();
    ask.stop();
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

  // Review of #72, M3 (WCAG 2.2 Focus Not Obscured): a control the keyboard reaches is scrolled clear of the floating bar (and of the
  // session bar while one shows), with the safe area.
  it('under 640px the document keeps the height of the floating bar free when it scrolls to a focused control', () => {
    expect(narrow()).toMatch(/html\s*\{[^}]*scroll-padding-block-end:\s*calc\([^;]*84px[^;]*env\(safe-area-inset-bottom\)[^;]*\);/);
    expect(narrow()).toMatch(/html\.has-sess\s*\{[^}]*scroll-padding-block-end:\s*calc\([^;]*84px[^;]*64px[^;]*env\(safe-area-inset-bottom\)[^;]*\);/);
  });

  // Review of #72, SHOULD 1: while a notice shows, the narrow page ends above the notice, not under it.
  it('under 640px the page ends above the floating bar and the toast while one shows', () => {
    expect(narrow()).toMatch(/\.shell\[data-layout='narrow'\] \.page:has\(\.toast\)\s*\{[^}]*padding-block-end:\s*calc\([^;]*84px[^;]*var\(--sp-8\)[^;]*\);/);
  });

  it('under 640px the toast and the update prompt sit above the floating bar, and above the session bar while one runs', () => {
    expect(narrow()).toMatch(/\.shell\[data-layout='narrow'\] \.toast[^{]*\{[^}]*inset-block-end:\s*calc\(84px[^;]*env\(safe-area-inset-bottom\)\);/);
    expect(narrow()).toMatch(/html\.has-sess :is\([^{]*\{[^}]*inset-block-end:\s*calc\(84px \+ 64px[^;]*\);/);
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
    expect(offline).toMatch(/border:\s*2px solid var\(--warm\)/);
  });

  // The smallest text of the shell is 12px (the approved mock's floor): Arabic letterforms at 11px are hard to read.
  it('sets the smallest text of the shell at 12px, not 11px', () => {
    expect(/--fs-small:\s*12px/.test(tokens)).toBe(true);
    expect(/\.nav-group-label\s*\{[^}]*font-size:\s*var\(--fs-small\)/.test(css)).toBe(true);
    expect(/\.bar-item\s*\{[^}]*font-size:\s*var\(--fs-small\)/.test(css)).toBe(true);
    expect(css).not.toMatch(/var\(--fs-min\)/);
  });

  // WCAG 1.4.1: in the rail the dot changes shape when offline; its words stay in the live region for assistive technology.
  it('keeps the connection words for assistive technology in the rail and the capsule (clipped, never display: none)', () => {
    const railClip = /\.sidebar\[data-rail\] :is\(([^)]*)\)\s*\{([^}]*)\}/.exec(css);
    expect(railClip?.[1]).toContain('.connection-label');
    expect(railClip?.[2]).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(railClip?.[2]).not.toMatch(/display:\s*none/);
    const capsule = /\.phone-capsule :is\(([^)]*)\)\s*\{([^}]*)\}/.exec(css);
    expect(capsule?.[1]).toContain('.connection-label');
    expect(capsule?.[2]).toMatch(/clip-path:\s*inset\(50%\)/);
  });

  // The top bar says the state in words («محفوظ» / «بلا اتصال · n بانتظار الإرسال») beside a rail too, so the offline
  // sentence is drawn on a phone only.
  it('draws the offline sentence on a phone only (the top bar of a wide screen says «بلا اتصال» itself)', () => {
    expect(/\.topbar-phone \.topbar-offline\s*\{[^}]*display:\s*block/.test(css)).toBe(true);
  });

  // On a phone the row is the whole width under the capsule, so 320px reads it without the capsule growing.
  it('on a phone the offline row takes its own line of the header', () => {
    expect(/\.topbar-phone\s*\{[^}]*flex-wrap:\s*wrap/.test(css)).toBe(true);
    const row = /\.topbar-phone \.topbar-offline\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(row).toMatch(/display:\s*block/);
    expect(row).toMatch(/flex-basis:\s*100%/);
  });

  it('keeps the shell on role tokens: no raw colour and no legacy --c-* colour in the shell rules (D-172)', () => {
    const shell = css.slice(css.indexOf('/* ---------- The frame ---------- */'), css.indexOf('/* ---------- Content column'));
    expect(shell).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/);
    expect(shell).not.toMatch(/var\(--c-/);
  });

  it('has no rule for a quick rail, a shortcuts dialog, a key chip or a floating quick button', () => {
    expect(css).not.toMatch(/\.quick-rail|\.quick-fab|\.quick-customize|\.sc-keys|\.sc-row|\.nav-kbd|\.ask-kbd|--quick-w|--fab-/);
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
