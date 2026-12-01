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
import { ConnectionStatus } from '../src/shell/ConnectionStatus';
import { BAR, isActive, NAV, navLinks } from '../src/shell/nav';
import { UpdatePrompt } from '../src/shell/UpdatePrompt';

// The navigation of the approved «beach» shell (issue #71): two items on top, the group «المسارات»
// with the collapsible parent «الهدوء», and three items pushed to the bottom. Only routes that exist.
// (Replaces the four groups of design section 3, which the new shell retires.)
type Expected = readonly [string, string | readonly (readonly [string, string])[]];
const EXPECTED_NAV: readonly { label: string | null; items: readonly Expected[] }[] = [
  { label: null, items: [['الرئيسية', '/'], ['اليوم', '/day']] },
  {
    label: 'المسارات',
    items: [
      ['الأهداف', '/goals'],
      ['العادات', '/habits'],
      ['الهدوء', [['التركيز', '/focus'], ['التنفّس', '/breath']]],
    ],
  },
  { label: null, items: [['المراجعة', '/review'], ['سؤال', '/ask'], ['الإعدادات', '/settings']] },
];
/** Every link of the navigation, in reading order (the children of «الهدوء» in their place). */
const ALL_LINKS = ['الرئيسية', 'اليوم', 'الأهداف', 'العادات', 'التركيز', 'التنفّس', 'المراجعة', 'سؤال', 'الإعدادات'];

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

describe('NAV (shell/nav.ts)', () => {
  it('has the sections of the beach shell with their items, the parent «الهدوء» and its children, in order', () => {
    const shape = NAV.map((section) => ({
      label: section.label ?? null,
      items: section.items.map((item) =>
        item.kind === 'parent' ? [item.label, item.children.map((c) => [c.label, c.href])] : [item.label, item.href],
      ),
    }));
    expect(shape).toEqual(EXPECTED_NAV);
  });

  it('gives every link a route pattern and an icon, and isActive knows exactly the routes of the menu', () => {
    const links = navLinks();
    expect(links.map((l) => l.label)).toEqual(ALL_LINKS);
    for (const link of links) {
      expect(link.icon, link.href).toMatch(/^M/);
      expect(isActive(link.href, link.href), link.href).toBe(true);
    }
    expect(isActive('/nowhere', '/nowhere')).toBe(false);
  });

  it('has the five entries of the bottom bar: four routes, then «المزيد»', () => {
    expect(BAR).toEqual(['/', '/habits', '/goals', '/day']);
  });
});

describe('the app shell', () => {
  it('renders one navigation landmark with an Arabic name: the links in order, «المسارات» a labelled group', () => {
    render(<App />);
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    const nav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' });
    // The children of the closed «الهدوء» are not reachable until it opens.
    const closed = ALL_LINKS.filter((name) => name !== 'التركيز' && name !== 'التنفّس');
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(closed);
    const paths = within(nav).getByRole('list', { name: 'المسارات' });
    expect(within(paths).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['الأهداف', '/goals'],
      ['العادات', '/habits'],
    ]);
    expect(within(paths).getByRole('button', { name: 'الهدوء' })).toBeTruthy();
  });

  it('«الهدوء» is a real disclosure button: aria-expanded and aria-controls, and it opens its two children', () => {
    render(<App />);
    const parent = screen.getByRole('button', { name: 'الهدوء' });
    expect(parent.tagName).toBe('BUTTON');
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    const panel = document.getElementById(parent.getAttribute('aria-controls') ?? '');
    expect(panel).not.toBeNull();
    fireEvent.click(parent);
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    expect(within(panel as HTMLElement).getAllByRole('link').map((a) => a.textContent)).toEqual(['التركيز', 'التنفّس']);
    fireEvent.click(parent);
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'التركيز' })).toBeNull();
  });

  it.each([
    ['/focus', 'التركيز'],
    ['/breath', 'التنفّس'],
  ])('opens «الهدوء» by itself when its child %s is the page, and marks the child current', async (path, title) => {
    go(path);
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: title });
    const parent = screen.getByRole('button', { name: 'الهدوء' });
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('link', { name: title }).getAttribute('aria-current')).toBe('page');
  });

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

  it('on the rail «الهدوء» opens a flyout with its children; Escape closes it and gives the focus back', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'الشريط الجانبي' }));
    const parent = screen.getByRole('button', { name: 'الهدوء' });
    parent.focus();
    fireEvent.click(parent);
    expect(parent.getAttribute('aria-expanded')).toBe('true');
    const flyout = document.getElementById(parent.getAttribute('aria-controls') ?? '') as HTMLElement;
    expect(flyout.classList.contains('rail-pop')).toBe(true);
    const links = within(flyout).getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['التركيز', 'التنفّس']);
    expect(document.activeElement).toBe(links[0]);
    fireEvent.keyDown(links[0] as HTMLElement, { key: 'Escape', code: 'Escape' });
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(parent);
  });

  // Review of #72, SHOULD 2: on the rail the icons carry their word as a tooltip, and the connection
  // state is not a colour alone.
  it('on the rail every icon-only item has a tooltip with its word; the connection state too', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'الشريط الجانبي' }));
    const nav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' });
    for (const link of within(nav).getAllByRole('link')) expect(link.getAttribute('title'), link.textContent ?? '').toBe(link.textContent);
    expect(screen.getByRole('button', { name: 'الهدوء' }).getAttribute('title')).toBe('الهدوء');
    const side = screen.getByRole('complementary', { name: 'الشريط الجانبي' });
    expect(side.querySelector('.connection')?.getAttribute('title')).toBe('متصل');
  });

  it('gives no tooltip when the words are shown (the full sidebar)', () => {
    render(<App />);
    const nav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' });
    expect(within(nav).getAllByRole('link').every((a) => !a.hasAttribute('title'))).toBe(true);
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
    expect(current.map((a) => a.textContent)).toEqual(['العادات']);
    await screen.findByRole('heading', { level: 1, name: 'تفاصيل العادة' });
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
    ['/day/morning', 'اليوم'],
    ['/day/evening', 'اليوم'],
    ['/habits', 'العادات'],
    ['/habits/new', 'عادة جديدة'],
    ['/habits/water', 'تفاصيل العادة'],
    ['/habits/water/edit', 'تعديل العادة'],
    ['/goals', 'الأهداف'],
    ['/goals/G-00000001', 'تفاصيل الهدف'],
    ['/review', 'المراجعة'],
    ['/focus', 'التركيز'],
    ['/breath', 'التنفّس'],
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
    const heading = await screen.findByRole('heading', { level: 1, name: 'اليوم' });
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

// Updated for #71: under 900px the drawer under a top bar («القائمة») is replaced by a fixed bottom bar
// of five entries, and «المزيد» opens the whole navigation in a modal sheet. The same guarantees
// (aria-expanded, Escape, focus back, focus held inside, a link closes it, a press outside closes it)
// are now asked of the sheet.
describe('the narrow width (under 900px): bottom bar and the «المزيد» sheet', () => {
  beforeEach(() => setWidth(390));

  const more = (): HTMLElement => screen.getByRole('button', { name: 'المزيد' });

  it('shows no sidebar and a bottom bar of exactly five entries, in order', () => {
    render(<App />);
    expect(screen.queryByRole('complementary', { name: 'الشريط الجانبي' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'القائمة' })).toBeNull();
    const bar = screen.getByRole('navigation', { name: 'التنقل السفلي' });
    const entries = [...bar.querySelectorAll<HTMLElement>('a[href], button')];
    expect(entries.map((e) => e.textContent)).toEqual(['الرئيسية', 'العادات', 'الأهداف', 'اليوم', 'المزيد']);
    expect(entries.map((e) => e.getAttribute('href'))).toEqual(['/', '/habits', '/goals', '/day', null]);
  });

  it('marks the current entry, and «المزيد» when the page lives in the sheet only', async () => {
    go('/habits/water');
    const { unmount } = render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'تفاصيل العادة' });
    const bar = screen.getByRole('navigation', { name: 'التنقل السفلي' });
    expect(within(bar).getByRole('link', { name: 'العادات' }).getAttribute('aria-current')).toBe('page');
    expect(more().hasAttribute('data-current')).toBe(false);
    unmount();
    go('/focus');
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'التركيز' });
    expect(more().hasAttribute('data-current')).toBe(true);
  });

  it('«المزيد» reports aria-expanded, opens a modal sheet with the whole navigation, Escape closes it and the focus returns', () => {
    render(<App />);
    const button = more();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    button.focus();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const sheet = screen.getByRole('dialog', { name: 'التنقل' });
    expect(sheet.tagName).toBe('DIALOG');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    const nav = within(sheet).getByRole('navigation', { name: 'كل الأقسام' });
    expect(within(nav).getByRole('button', { name: 'الهدوء' })).toBeTruthy();
    fireEvent.click(within(nav).getByRole('button', { name: 'الهدوء' }));
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(ALL_LINKS);
    expect(sheet.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'التنقل' })).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('holds the focus inside the open sheet: Tab from the last control wraps to the first, Shift+Tab back', () => {
    render(<App />);
    fireEvent.click(more());
    const sheet = screen.getByRole('dialog', { name: 'التنقل' });
    const first = within(sheet).getByRole('button', { name: 'إغلاق' });
    const last = within(sheet).getByRole('link', { name: 'الإعدادات' });
    last.focus();
    const forward = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const back = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('choosing a link closes the sheet and goes there', async () => {
    render(<App />);
    fireEvent.click(more());
    const sheet = screen.getByRole('dialog', { name: 'التنقل' });
    fireEvent.click(within(sheet).getByRole('link', { name: 'المراجعة' }));
    await screen.findByRole('heading', { level: 1, name: 'المراجعة' });
    expect(screen.queryByRole('dialog', { name: 'التنقل' })).toBeNull();
    expect(more().getAttribute('aria-expanded')).toBe('false');
  });

  // Review of #72, SHOULD 5: the I-4 case of the old drawer, the link of the page already shown.
  it('closes on choosing the link of the page already shown and gives the focus back to «المزيد»', () => {
    render(<App />);
    const button = more();
    button.focus();
    fireEvent.click(button);
    const sheet = screen.getByRole('dialog', { name: 'التنقل' });
    const home = within(sheet).getByRole('link', { name: 'الرئيسية' });
    expect(home.getAttribute('aria-current')).toBe('page');
    fireEvent.click(home);
    expect(screen.queryByRole('dialog', { name: 'التنقل' })).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('closes on a press on the backdrop and gives the focus back to «المزيد»', () => {
    render(<App />);
    const button = more();
    button.focus();
    fireEvent.click(button);
    fireEvent.click(document.querySelector('.layer-sheet [data-layer-backdrop]') as HTMLElement);
    expect(screen.queryByRole('dialog', { name: 'التنقل' })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('keeps the brand and the connection state in the header, and shows no bottom bar on the pairing page', async () => {
    render(<App />);
    const header = screen.getByRole('banner');
    expect(header.querySelector('.brand')?.textContent).toBe('يومي');
    expect(within(header).getByRole('status').textContent).toContain('متصل');
    cleanupAndPair();
    await screen.findByRole('heading', { level: 1, name: 'الإقران' });
    expect(screen.queryByRole('navigation', { name: 'التنقل السفلي' })).toBeNull();
    expect(document.querySelector('.brand')).not.toBeNull();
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
    ['KeyO', '/goals'],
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

  it('makes .sidebar-nav the scroll container so the sidebar foot never scrolls away (I-3)', () => {
    const navBlock = /\.sidebar-nav\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(navBlock).toMatch(/min-block-size:\s*0/);
    expect(navBlock).toMatch(/overflow-y:\s*auto/);
    const sidebarBlock = /\.sidebar\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(sidebarBlock).not.toMatch(/overflow-y:\s*auto/);
  });

  const narrow = (): string => {
    const at = css.indexOf('@media (width < 900px) {');
    expect(at).toBeGreaterThan(-1);
    let depth = 0;
    for (let i = css.indexOf('{', at); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') depth -= 1;
      if (depth === 0) return css.slice(at, i);
    }
    return '';
  };

  // Review of #72, M2: on /pair under 900px the bar of the name took half the free height.
  it('under 900px the shell rows are auto then 1fr, so the pairing bar keeps its own height', () => {
    expect(narrow()).toMatch(/\.shell\s*\{[^}]*grid-template-rows:\s*auto 1fr;/);
  });

  // Review of #72, M3 (WCAG 2.2 Focus Not Obscured): a control the keyboard reaches is scrolled clear of
  // the fixed bottom bar, with the safe area.
  it('under 900px the document keeps the height of the bottom bar free when it scrolls to a focused control', () => {
    expect(narrow()).toMatch(/html\s*\{[^}]*scroll-padding-block-end:\s*calc\([^;]*64px[^;]*env\(safe-area-inset-bottom\)[^;]*\);/);
  });

  // Review of #72, SHOULD 1: while a notice shows, the narrow page ends above the notice, not under it.
  it('under 900px the page ends above the bottom bar and the toast while one shows', () => {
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

  it('gives .not-found-link inline padding so the focus ring does not touch the letters (M-9)', () => {
    const linkBlock = /\.not-found-link\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(linkBlock).toMatch(/padding-inline:\s*var\(--sp-2\)/);
  });

  it('scopes the programmatic focus outline rule to #main and #main h1 (M-10)', () => {
    expect(css).not.toMatch(/(?:^|\n)\s*\[tabindex=['"]-1['"]\]:focus\s*\{/);
    expect(css).toMatch(/#main(?:\[tabindex=['"]-1['"]\])?:focus,\s*#main h1(?:\[tabindex=['"]-1['"]\])?:focus\s*\{\s*outline:\s*none;/);
  });
});
