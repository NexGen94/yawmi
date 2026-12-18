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
const BAR_TOP = H - 64; // the floating bar that holds the «+» button
const MENU_H = 170;

interface Scene {
  sess?: { top: number; bottom: number };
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
    if (el.classList.contains('new-menu-bar')) return box(BAR_TOP, H - 8);
    if (el.classList.contains('sess-bar')) return scene.sess ? box(scene.sess.top, scene.sess.bottom) : box(0, 0);
    if (el.classList.contains('topbar')) return box(0, scene.topbarBottom ?? 56);
    if (el.classList.contains('toast-dock')) return box(0, scene.dockH ?? 0);
    if (el.getAttribute('role') === 'menu') {
      const lift = parseFloat(el.style.getPropertyValue('--pop-lift')) || 0;
      const max = parseFloat(el.style.getPropertyValue('--pop-max')) || Infinity;
      const bottom = BAR_TOP - 8 - lift;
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

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: H });
});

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
    stage({ sess: { top: H - 84 - 62, bottom: H - 84 } });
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
