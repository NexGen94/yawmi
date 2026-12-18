// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';

import { NewMenu } from '../../src/shell/NewMenu';
import { decls, parseSheet } from '../ui/css-text';

// V3-13 (D-188): at 390 the quick-add menu of the floating bar opened over the notice of the toast dock and hid its words
// and «تراجع» (D-175 had only made the menu take its own clicks). While the menu is open the dock now stands above it:
// the menu tells the page how far up its top edge is (--dock-lift), and the dock's offset follows. The layout is
// measured at 390 in e2e/layers-notice.spec.ts.
afterEach(() => {
  cleanup();
  document.documentElement.style.removeProperty('--dock-lift');
});

const lift = (): string => document.documentElement.style.getPropertyValue('--dock-lift');

describe('the dock while the quick-add menu of the floating bar is open', () => {
  it('the menu sets how far up the dock goes, and takes it back when it closes', () => {
    render(<NewMenu bar />);
    expect(lift()).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة سريعة' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(lift()).toMatch(/^\d+(\.\d+)?px$/);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(lift()).toBe('');
  });

  it('the «جديد» menu of the top bar opens downward and moves nothing', () => {
    render(<NewMenu />);
    fireEvent.click(screen.getByRole('button', { name: 'جديد' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(lift()).toBe('');
  });

  it('the dock stands at that height while the menu is open', () => {
    const rule = decls(parseSheet('components.css'), "html:has(.bar-plus[aria-expanded='true']) .toast-dock");
    expect(rule['inset-block-end']).toBe('var(--dock-lift, var(--dock-offset))');
  });
});
