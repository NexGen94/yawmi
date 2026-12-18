// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DisplaySection } from '../src/pages/settings/DisplaySection';
import { readTheme, THEME_KEY } from '../src/settings/theme';
import { setTheme } from '../src/settings/theme-choice';
import { SETTINGS } from './helpers/indicator-fixtures';
import { ThemeToggle } from '../src/shell/ThemeToggle';

// The theme control of #71: three states (system, light, dark), one localStorage key, applied as
// data-theme on <html> before the first paint (public/theme-init.js) so nothing flashes.

const webRoot = resolve(import.meta.dirname, '..');
const read = (path: string): string => readFileSync(join(webRoot, path), 'utf8');
const html = document.documentElement;

beforeEach(() => {
  localStorage.clear();
  html.removeAttribute('data-theme');
});
afterEach(() => {
  localStorage.clear();
  html.removeAttribute('data-theme');
});

describe('settings/theme.ts', () => {
  it('is «system» with nothing saved, and with a value it does not know', () => {
    expect(readTheme()).toBe('system');
    localStorage.setItem(THEME_KEY, 'purple');
    expect(readTheme()).toBe('system');
  });

  it('saves light and dark under one key and sets data-theme on <html>; system removes both', () => {
    expect(THEME_KEY).toBe('yawmi.theme');
    setTheme('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(html.getAttribute('data-theme')).toBe('dark');
    setTheme('light');
    expect(localStorage.getItem(THEME_KEY)).toBe('light');
    expect(html.getAttribute('data-theme')).toBe('light');
    setTheme('system');
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
    expect(html.hasAttribute('data-theme')).toBe(false);
  });
});

describe('ThemeToggle', () => {
  it('is a radio group «المظهر» of three: تلقائي، فاتح، داكن; the saved one is checked', () => {
    localStorage.setItem(THEME_KEY, 'light');
    render(<ThemeToggle />);
    const group = screen.getByRole('radiogroup', { name: 'المظهر' });
    const radios = within(group).getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('aria-label') ?? r.textContent)).toEqual(['تلقائي', 'فاتح', 'داكن']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    for (const radio of radios) expect(radio.tagName).toBe('BUTTON');
  });

  it('choosing داكن applies and saves it, and a second toggle on the page follows', () => {
    render(
      <>
        <ThemeToggle />
        <ThemeToggle compact />
      </>,
    );
    const [first, second] = screen.getAllByRole('radiogroup', { name: 'المظهر' }) as [HTMLElement, HTMLElement];
    fireEvent.click(within(first).getAllByRole('radio')[2] as HTMLElement);
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(within(second).getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
  });

  // Review of #72, SHOULD 7: a choice made in another tab reaches this one.
  it('follows a choice made in another tab (the storage event)', () => {
    render(<ThemeToggle />);
    localStorage.setItem(THEME_KEY, 'dark');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: 'dark' }));
    });
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(screen.getAllByRole('radio').map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    localStorage.removeItem(THEME_KEY);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY, newValue: null }));
    });
    expect(html.hasAttribute('data-theme')).toBe(false);
  });

  it('arrow keys move the choice (one Tab stop)', () => {
    render(<ThemeToggle />);
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    // RTL: ArrowLeft goes forward.
    html.setAttribute('dir', 'rtl');
    fireEvent.keyDown(radios[0] as HTMLElement, { key: 'ArrowLeft' });
    expect(html.getAttribute('data-theme')).toBe('light');
  });

  // V3-11 (D-171, D-183): a choice group answers no Home and no End
  it('Home and End are not taken and choose nothing', () => {
    render(<ThemeToggle />);
    const radios = screen.getAllByRole('radio');
    for (const key of ['Home', 'End']) expect(fireEvent.keyDown(radios[0] as HTMLElement, { key }), key).toBe(true);
    expect(html.hasAttribute('data-theme')).toBe(false);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
  });
});

describe('Settings carries the same control', () => {
  it('the «العرض» card has the «المظهر» group, usable even offline (the choice stays on this device)', () => {
    render(<DisplaySection settings={SETTINGS} online={false} onSave={() => Promise.resolve(true)} />);
    const group = screen.getByRole('radiogroup', { name: 'المظهر' });
    const dark = within(group).getAllByRole('radio')[2] as HTMLButtonElement;
    expect(dark.disabled).toBe(false);
    fireEvent.click(dark);
    expect(html.getAttribute('data-theme')).toBe('dark');
  });
});

describe('no flash: the theme is on <html> before the first paint', () => {
  it('index.html loads public/theme-init.js, a classic script in <head>, before the app module', () => {
    const index = read('index.html');
    const head = index.slice(0, index.indexOf('</head>'));
    expect(head).toMatch(/<script src="\/theme-init\.js"><\/script>/);
    expect(index.indexOf('/theme-init.js')).toBeLessThan(index.indexOf('/src/main.tsx'));
  });

  it.each([
    ['dark', 'dark'],
    ['light', 'light'],
    ['system', null],
    ['nonsense', null],
  ])('theme-init.js with %s saved sets data-theme to %s', (saved, expected) => {
    localStorage.setItem(THEME_KEY, saved);
    new Function(read('public/theme-init.js'))();
    expect(html.getAttribute('data-theme')).toBe(expected);
  });

  it('theme-init.js survives storage that throws', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    try {
      expect(() => new Function(read('public/theme-init.js'))()).not.toThrow();
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
    }
  });

  it('the service worker precaches theme-init.js so an offline start has it too', async () => {
    const { pwaOptions } = await import('../pwa.config');
    expect(pwaOptions.includeAssets).toContain('theme-init.js');
  });
});

describe('tokens.css: the scheme follows the choice', () => {
  const tokens = read('src/styles/tokens.css');
  const block = (head: string): string => {
    const at = tokens.indexOf(head);
    expect(at, head).toBeGreaterThan(-1);
    const open = tokens.indexOf('{', at + head.length - 1);
    let depth = 0;
    for (let i = open; i < tokens.length; i += 1) {
      if (tokens[i] === '{') depth += 1;
      if (tokens[i] === '}') depth -= 1;
      if (depth === 0) return tokens.slice(open + 1, i);
    }
    return '';
  };
  const decls = (text: string): string[] =>
    [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => `${m[1]}: ${m[2]?.trim()}`);

  it('the system dark block skips a person who chose light, and the chosen dark block holds the same values', () => {
    const media = block('@media (prefers-color-scheme: dark) {');
    expect(media).toContain(':root:not([data-theme="light"])');
    const chosen = block(':root[data-theme="dark"] {');
    expect(decls(chosen).length).toBeGreaterThan(30);
    expect(decls(chosen)).toEqual(decls(media));
  });

  it('color-scheme follows the choice', () => {
    expect(block(':root[data-theme="light"] {')).toMatch(/color-scheme:\s*light;/);
    expect(block(':root[data-theme="dark"] {')).toMatch(/color-scheme:\s*dark;/);
    expect(block('@media (prefers-color-scheme: dark) {')).toMatch(/color-scheme:\s*dark;/);
  });
});
