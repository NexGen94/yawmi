import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ASK, FOOT, isActive, NAV_GROUPS, navLinks, sectionOf, SETTINGS, tabOf, TABS } from '../src/shell/nav';

const src = resolve(import.meta.dirname, '..', 'src');

describe('nav: tabOf', () => {
  it.each([
    ['/', 'home'],
    ['/day', 'day'],
    ['/day/morning', 'day'],
    ['/day/evening', 'day'],
    ['/habits', 'progress'],
    ['/habits/abc', 'progress'],
    ['/habits/abc/edit', 'progress'],
    ['/tasks', 'progress'],
    ['/goals', 'progress'],
    ['/goals/G-1', 'progress'],
    ['/review', 'progress'],
    ['/focus', 'sessions'],
    ['/breath', 'sessions'],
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
    const hrefs = [...NAV_GROUPS.flatMap((g) => g.items.map((l) => l.href)), FOOT.ask.href, FOOT.settings.href, ...TABS.map((t) => t.href)];
    expect(hrefs.length).toBeGreaterThan(8);
    for (const href of hrefs) expect(registered(href), href).toBe(true);
  });

  it('has no entry for /calendar (its page does not exist on main yet), and /meditate is a registered route with «التأمل» in the sessions group (W14)', () => {
    const all = navLinks().map((l) => l.href);
    for (const later of ['/calendar']) expect(all).not.toContain(later);
    expect(registered('/calendar')).toBe(false);
    expect(registered('/meditate')).toBe(true);
    expect(registered('/meditate/session')).toBe(true);
    const sessions = NAV_GROUPS.find((g) => g.id === 'sessions');
    expect(sessions?.items.map((l) => [l.label, l.href])).toContainEqual(['التأمل', '/meditate']);
  });

  it('keeps «سؤال» and the settings outside the groups, and /pair off the menu', () => {
    const grouped = NAV_GROUPS.flatMap((g) => g.items);
    expect(grouped).not.toContain(ASK);
    expect(grouped).not.toContain(SETTINGS);
    expect(navLinks().map((l) => l.href)).not.toContain('/pair');
  });
});

describe('nav: the groups and the section switch', () => {
  it('has the groups «يومي», «الجلسات», «التقدّم» in order with their pages', () => {
    expect(NAV_GROUPS.map((g) => [g.label, g.items.map((l) => l.label)])).toEqual([
      ['يومي', ['الرئيسية', 'اليوم']],
      ['الجلسات', ['التركيز', 'التنفّس', 'التأمل']],
      ['التقدّم', ['العادات', 'المهام', 'الأهداف', 'المراجعة']],
    ]);
  });

  it('gives every link an icon and a route pattern, and isActive knows exactly the routes of the menu', () => {
    for (const link of navLinks()) {
      expect(link.icon, link.href).toMatch(/^M/);
      expect(isActive(link.href, link.href), link.href).toBe(true);
    }
    expect(isActive('/nowhere', '/nowhere')).toBe(false);
  });

  it('takes the letters beside an item from the shortcut list', () => {
    expect(navLinks().find((l) => l.href === '/')?.kbd).toEqual(['G', 'H']);
    expect(navLinks().find((l) => l.href === '/tasks')?.kbd).toEqual(['G', 'T']);
    expect(navLinks().find((l) => l.href === '/review')?.kbd).toBeUndefined();
  });

  it('the section of a page is its group on «التقدّم» and «الجلسات», and none elsewhere', () => {
    expect(sectionOf('/review')?.items.map((l) => l.label)).toEqual(['العادات', 'المهام', 'الأهداف', 'المراجعة']);
    expect(sectionOf('/tasks')?.title).toBe('التقدّم');
    expect(sectionOf('/breath')?.items.map((l) => l.label)).toEqual(['التركيز', 'التنفّس', 'التأمل']);
    expect(sectionOf('/meditate/session')?.title).toBe('الجلسات');
    expect(sectionOf('/')).toBeNull();
    expect(sectionOf('/day')).toBeNull();
    expect(sectionOf('/ask')).toBeNull();
  });
});
