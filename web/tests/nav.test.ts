import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { crumbsOf, FOOT, isActive, NAV_GROUPS, navLinks, SESSION_PAGES, sectionOf, SETTINGS, tabOf, TABS } from '../src/shell/nav';

const src = resolve(import.meta.dirname, '..', 'src');

describe('nav: tabOf', () => {
  it.each([
    ['/', 'home'],
    ['/day', 'day'],
    ['/day/morning', 'day'],
    ['/day/evening', 'day'],
    ['/calendar', 'day'],
    ['/week', 'day'],
    ['/habits', 'progress'],
    ['/habits/abc', 'progress'],
    ['/habits/abc/edit', 'progress'],
    ['/tasks', 'progress'],
    ['/goals', 'progress'],
    ['/goals/G-1', 'progress'],
    ['/review', 'progress'],
    ['/focus', 'sessions'],
    ['/focus/session', 'sessions'],
    ['/breath', 'sessions'],
    ['/breath/session', 'sessions'],
    ['/meditate', 'sessions'],
    ['/meditate/session', 'sessions'],
    ['/ask', null],
    ['/settings', null],
    ['/nope', null],
  ] as const)('%s belongs to the tab %s', (path, tab) => {
    expect(tabOf(path)).toBe(tab);
  });

  it('ignores a trailing slash', () => {
    expect(tabOf('/habits/')).toBe('progress');
  });
});

describe('nav: only registered routes', () => {
  // The Route paths of app.tsx, `:param` segments matched as one segment.
  const routes = [...readFileSync(join(src, 'app.tsx'), 'utf8').matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1] as string);
  const registered = (href: string): boolean =>
    routes.some((route) => new RegExp(`^${route.replace(/:[^/]+/g, '[^/]+')}$`).test(href));

  it('every href of nav.ts (groups, foot, tabs) matches a <Route path> of app.tsx', () => {
    const hrefs = [...NAV_GROUPS.flatMap((g) => g.items.map((l) => l.href)), ...SESSION_PAGES.map((l) => l.href), FOOT.settings.href, ...TABS.map((t) => t.href)];
    expect(hrefs.length).toBeGreaterThan(8);
    for (const href of hrefs) expect(registered(href), href).toBe(true);
  });

  it('/calendar is registered and on the menu (W12), and /meditate is a registered route that «الجلسات» leads to (W14, D-171 #13)', () => {
    const all = navLinks().map((l) => l.href);
    expect(all).toContain('/calendar');
    expect(registered('/calendar')).toBe(true);
    expect(registered('/meditate')).toBe(true);
    expect(registered('/meditate/session')).toBe(true);
    // the focus and the breath have their session pages too (D-171 #15)
    expect(registered('/focus/session')).toBe(true);
    expect(registered('/breath/session')).toBe(true);
    expect(SESSION_PAGES.map((l) => [l.label, l.href])).toContainEqual(['التأمل', '/meditate']);
    // focus, breath and meditation are ONE item of the menu: «الجلسات»
    expect(navLinks().filter((l) => ['/focus', '/breath', '/meditate'].includes(l.href)).map((l) => l.label)).toEqual(['الجلسات']);
  });

  it('keeps the settings outside the groups (pinned at the foot), and /pair and /ask off the menu', () => {
    const grouped = NAV_GROUPS.flatMap((g) => g.items);
    expect(grouped).not.toContain(SETTINGS);
    expect(navLinks().map((l) => l.href)).not.toContain('/ask');
    expect(navLinks().map((l) => l.href)).not.toContain('/pair');
  });
});

describe('nav: the groups and the section switch', () => {
  it('has the groups «يومي», «التقدّم» and a last quiet one with «الجلسات» and «رسالتي ورؤيتي», in order', () => {
    expect(NAV_GROUPS.map((g) => [g.label, g.items.map((l) => l.label)])).toEqual([
      ['يومي', ['الرئيسية', 'اليوم', 'هذا الأسبوع', 'التقويم']],
      ['التقدّم', ['المهام', 'العادات', 'الأهداف', 'المراجعة']],
      ['المزيد', ['الجلسات', 'رسالتي ورؤيتي']],
    ]);
    expect(NAV_GROUPS.map((g) => g.quiet === true)).toEqual([false, false, true]);
  });

  it('gives every link an icon and a route pattern, and isActive knows exactly the routes of the menu', () => {
    for (const link of navLinks()) {
      expect(Array.isArray(link.icon) && link.icon.length > 0, link.href).toBe(true);
      expect(isActive(link.href, link.href), link.href).toBe(true);
    }
    expect(isActive('/nowhere', '/nowhere')).toBe(false);
  });

  it('names no key anywhere: a link has no `kbd` and the shell lists none (D-171)', () => {
    for (const link of navLinks()) expect(Object.keys(link), link.href).not.toContain('kbd');
  });

  it('the section of a page is its group on «التقدّم» and «الجلسات», and none elsewhere', () => {
    expect(sectionOf('/review')?.items.map((l) => l.label)).toEqual(['المهام', 'العادات', 'الأهداف', 'المراجعة']);
    expect(sectionOf('/tasks')?.title).toBe('التقدّم');
    expect(sectionOf('/breath')?.items.map((l) => l.label)).toEqual(['التركيز', 'التنفّس', 'التأمل']);
    expect(sectionOf('/meditate/session')?.title).toBe('الجلسات');
    expect(sectionOf('/')).toBeNull();
    expect(sectionOf('/ask')).toBeNull();
  });

  // W12 fix round 1 (MUST): the calendar is not on the bottom bar, so on a phone the day tab's own
  // switch is the way to it (the approved mock: «اليوم · التقويم»; «الرئيسية» stays out of it).
  // V2-P4 (D-158 م3): «هذا الأسبوع» sits between them, on the same tab and in the same switch.
  it('the day tab holds «اليوم · هذا الأسبوع · التقويم» as a section of «يومي», on each of its pages', () => {
    for (const path of ['/day', '/day/morning', '/day/evening', '/week', '/calendar']) {
      const section = sectionOf(path);
      expect(section?.title, path).toBe('يومي');
      expect(section?.items.map((l) => l.label), path).toEqual(['اليوم', 'هذا الأسبوع', 'التقويم']);
    }
    expect(sectionOf('/')).toBeNull();
  });
});

describe('nav: the breadcrumbs of the top bar', () => {
  it('reads «يومي › the page» for a top page, with «يومي» a link home', () => {
    expect(crumbsOf('/tasks')).toEqual([{ label: 'يومي', href: '/' }, { label: 'المهام' }]);
    expect(crumbsOf('/')).toEqual([{ label: 'يومي', href: '/' }, { label: 'الرئيسية' }]);
  });

  it('puts a child page under its section, which is a link', () => {
    expect(crumbsOf('/habits/abc')).toEqual([{ label: 'يومي', href: '/' }, { label: 'العادات', href: '/habits' }, { label: 'العادة' }]);
    expect(crumbsOf('/day/morning')).toEqual([{ label: 'يومي', href: '/' }, { label: 'اليوم', href: '/day' }, { label: 'يومية الصباح' }]);
    // V3-10A (D-171 #6): the page of the assistant carries its name; «سؤال» is the button that opens it
    expect(crumbsOf('/ask')).toEqual([{ label: 'يومي', href: '/' }, { label: 'مساعد يومي' }]);
  });

  // V3-05 (plan 3.2): the three pages under «اليوم» carry the names the day board's links use, and the log keeps
  // «اليوم» lit in the side menu
  it('names the day pages as the board does, and lights «اليوم» on the log', () => {
    expect(crumbsOf('/day/evening').map((c) => c.label)).toEqual(['يومي', 'اليوم', 'يومية المساء']);
    expect(crumbsOf('/day/log').map((c) => c.label)).toEqual(['يومي', 'اليوم', 'الحماس والامتنان']);
    expect(isActive('/day', '/day/log')).toBe(true);
    expect(tabOf('/day/log')).toBe('day');
  });

  it('puts focus, breath and meditation under «الجلسات»', () => {
    expect(crumbsOf('/breath').map((c) => c.label)).toEqual(['يومي', 'الجلسات', 'التنفّس']);
    expect(crumbsOf('/meditate/session').map((c) => c.label)).toEqual(['يومي', 'الجلسات', 'التأمل']);
    expect(crumbsOf('/focus/session').map((c) => c.label)).toEqual(['يومي', 'الجلسات', 'التركيز']);
    expect(crumbsOf('/breath/session').map((c) => c.label)).toEqual(['يومي', 'الجلسات', 'التنفّس']);
    expect(crumbsOf('/focus').map((c) => c.label)).toEqual(['يومي', 'الجلسات']);
  });

  it('has none for a path that is no page', () => {
    expect(crumbsOf('/nowhere')).toEqual([]);
  });
});
