// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NewMenu } from '../../src/shell/NewMenu';
import { decls, parseSheet } from '../ui/css-text';

// V3-13 (review of PR 220): at 390×844 with a running session the «+» menu of the floating bar opened behind the session
// bar (z-index 45 over the bar's 40), which covered «موعد» and «تسجيل عادة». The menu now reads where the session bar is
// drawn and stands clear above it; the dock of the notice follows the menu's new top. The layout is measured in e2e
// (session-shell.spec.ts); here the rendered boxes are stubbed, and the menu's box follows the values the menu sets.

const H = 844;
const MENU_H = 170;
/** The window's height, which a test may change and then send «resize». */
let height = H;
const setHeight = (h: number): void => {
  height = h;
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
};

interface Scene {
  sess?: { top: number; bottom: number } | 'phone';
  topbarBottom?: number;
  menuH?: number;
  dockH?: number;
}

const box = (top: number, bottom: number): DOMRect =>
  ({ top, bottom, left: 0, right: 390, width: 390, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

/** The boxes of the page; the menu's own box moves with the lift and the cap it was given. */
function stage(scene: Scene): void {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const el = this as HTMLElement;
    const barTop = height - 64; // the floating bar that holds the «+» button
    if (el.classList.contains('new-menu-bar')) return box(barTop, height - 8);
    // the session bar of a phone: 84px up, 62px high (or where the scene puts it)
    if (el.classList.contains('sess-bar')) {
      if (!scene.sess) return box(0, 0);
      return scene.sess === 'phone' ? box(height - 84 - 62, height - 84) : box(scene.sess.top, scene.sess.bottom);
    }
    if (el.classList.contains('topbar')) return box(0, scene.topbarBottom ?? 56);
    if (el.classList.contains('toast-dock')) return box(0, scene.dockH ?? 0);
    if (el.getAttribute('role') === 'menu') {
      const lift = parseFloat(el.style.getPropertyValue('--pop-lift')) || 0;
      const max = parseFloat(el.style.getPropertyValue('--pop-max')) || Infinity;
      const bottom = barTop - 8 - lift;
      return box(bottom - Math.min(scene.menuH ?? MENU_H, max), bottom);
    }
    return box(0, 0);
  });
}

function page(withSession: boolean): void {
  const top = document.createElement('header');
  top.className = 'topbar';
  document.body.append(top);
  if (withSession) {
    const sess = document.createElement('section');
    sess.className = 'sess-bar';
    document.body.append(sess);
  }
}

const open = (): HTMLElement => {
  fireEvent.click(screen.getByRole('button', { name: 'إضافة سريعة' }));
  return screen.getByRole('menu');
};
const root = (name: string): string => document.documentElement.style.getPropertyValue(name);

beforeEach(() => setHeight(H));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.querySelectorAll('.topbar, .sess-bar').forEach((el) => el.remove());
  document.documentElement.style.removeProperty('--dock-lift');
  document.documentElement.classList.remove('dock-yields');
});

describe('the «+» menu of the floating bar and the session bar', () => {
  it('with no session the menu stays over its button, and the dock stands above its top', () => {
    page(false);
    stage({});
    render(<NewMenu bar />);
    const menu = open();
    expect(menu.style.getPropertyValue('--pop-lift')).toBe('');
    // the menu's top is 772 - 170 = 602; the dock stands a gap above it
    expect(root('--dock-lift')).toBe(`${H - 602 + 8}px`);
  });

  it('with a session the menu stands clear above the session bar, and the dock above the lifted menu', () => {
    page(true);
    // the session bar of a phone: 84px up, 62px high
    stage({ sess: 'phone' });
    render(<NewMenu bar />);
    const menu = open();
    // the menu's foot was at 772; it goes to a gap above the bar's top (698 - 8 = 690)
    expect(menu.style.getPropertyValue('--pop-lift')).toBe('82px');
    expect(menu.getBoundingClientRect().bottom).toBeLessThanOrEqual(H - 84 - 62 - 8);
    // the dock follows the menu's new top (690 - 170 = 520), not where it was before the lift
    expect(root('--dock-lift')).toBe(`${H - 520 + 8}px`);
  });

  it('the menu of the floating bar is lifted by the value it measured', () => {
    const rule = decls(parseSheet('layout.css'), '.pop-up');
    expect(rule['inset-block-end']).toBe('calc(100% + var(--sp-2) + var(--pop-lift, 0px))');
  });
});

// V3-13 (review of PR 220): at 390×390 the dock stood above a tall menu and its notice went 31.5px out of the window, over
// the page's filters. The menu now keeps below the top bar (it scrolls inside its own box when it is capped), and when the
// window has no room for the notice above it, the notice yields while the menu is open and comes back when it closes.
describe('the «+» menu and the notice in a short window', () => {
  const capOf = (menu: HTMLElement): string => menu.style.getPropertyValue('--pop-max');
  const yields = (): boolean => document.documentElement.classList.contains('dock-yields');

  it('at 390×390 with a session: the menu stays between the top bar and the session bar, and the notice yields', () => {
    setHeight(390);
    page(true);
    stage({ sess: 'phone', menuH: 200, dockH: 44 });
    render(<NewMenu bar />);
    const menu = open();
    // the session bar's top is 390 - 146 = 244: the menu's foot is a gap above it (236), its top a gap below the top bar (64)
    expect(menu.style.getPropertyValue('--pop-lift')).toBe('82px');
    expect(capOf(menu)).toBe('172px');
    expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(56 + 8);
    expect(root('--dock-lift')).toBe(`${390 - 64 + 8}px`);
    // no room for a 44px notice between the top bar and the menu
    expect(yields()).toBe(true);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(yields()).toBe(false);
    expect(root('--dock-lift')).toBe('');
  });

  it('with room above the menu the notice stays, whole, above it', () => {
    setHeight(390);
    page(false);
    stage({ menuH: 150, dockH: 44 });
    render(<NewMenu bar />);
    const menu = open();
    // the menu's top is 318 - 150 = 168; the notice needs 8 + 44 above it and the top bar ends at 56 + 8
    expect(capOf(menu)).toBe('');
    expect(yields()).toBe(false);
  });

  it('measures again when the window changes size', () => {
    page(true);
    stage({ sess: 'phone', menuH: 200, dockH: 44 });
    render(<NewMenu bar />);
    const menu = open();
    expect(capOf(menu)).toBe('');
    expect(yields()).toBe(false);
    setHeight(390);
    fireEvent(window, new Event('resize'));
    expect(capOf(menu)).toBe('172px');
    expect(yields()).toBe(true);
    setHeight(H);
    fireEvent(window, new Event('resize'));
    expect(capOf(menu)).toBe('');
    expect(yields()).toBe(false);
  });

  it('with no box drawn (no layout) nothing is capped and the notice does not yield', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => box(0, 0));
    page(true);
    render(<NewMenu bar />);
    const menu = open();
    expect(capOf(menu)).toBe('');
    expect(menu.style.getPropertyValue('--pop-lift')).toBe('');
    expect(yields()).toBe(false);
  });

  it('the menu is capped by the value it measured, and the notice yields only while the menu is open', () => {
    expect(decls(parseSheet('layout.css'), '.pop-up')['max-block-size']).toBe('min(70dvh, 520px, var(--pop-max, 100dvh))');
    const rule = decls(parseSheet('components.css'), "html.dock-yields:has(.bar-plus[aria-expanded='true']) .toast-dock");
    expect(rule.visibility).toBe('hidden');
  });
});
