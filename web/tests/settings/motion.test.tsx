// @vitest-environment happy-dom
// V3-09 item 5: «تقليل الحركة» in «العرض». It follows the device by default: with the system asking for less motion
// the switch is on and says it follows the device; otherwise it is off, and switching it on reduces the motion on this
// device (localStorage `yawmi.motion`, `data-motion="reduce"` on <html>, applied before the first paint), for the
// stylesheets (a global rule) and for the code that moves (useReducedMotion).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useReducedMotion } from '../../src/breath/useClock';
import { MotionSwitch } from '../../src/pages/settings/DisplaySection';
import { applyMotion, MOTION_KEY, readMotion } from '../../src/settings/motion';

function media(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

function Probe() {
  return <p data-testid="probe">{useReducedMotion() ? 'reduced' : 'full'}</p>;
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-motion');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('«تقليل الحركة»', () => {
  it('follows the device by default: off, nothing saved, no attribute', () => {
    media(false);
    render(<MotionSwitch />);
    const toggle = screen.getByRole('switch', { name: 'تقليل الحركة' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(readMotion()).toBe('system');
    expect(document.documentElement.hasAttribute('data-motion')).toBe(false);
  });

  it('switched on: saved on this device, on <html>, and the moving code is still; off again: back to the device', () => {
    media(false);
    render(
      <>
        <MotionSwitch />
        <Probe />
      </>,
    );
    expect(screen.getByTestId('probe').textContent).toBe('full');
    fireEvent.click(screen.getByRole('switch', { name: 'تقليل الحركة' }));
    expect(localStorage.getItem(MOTION_KEY)).toBe('reduce');
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduce');
    expect(screen.getByTestId('probe').textContent).toBe('reduced');
    fireEvent.click(screen.getByRole('switch', { name: 'تقليل الحركة' }));
    expect(localStorage.getItem(MOTION_KEY)).toBeNull();
    expect(document.documentElement.hasAttribute('data-motion')).toBe(false);
    expect(screen.getByTestId('probe').textContent).toBe('full');
  });

  it('with the system asking for less motion it is on, cannot be switched off here, and says why', () => {
    media(true);
    render(<MotionSwitch />);
    const toggle = screen.getByRole('switch', { name: 'تقليل الحركة' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(toggle.hasAttribute('disabled') || toggle.getAttribute('aria-disabled') === 'true').toBe(true);
    expect(screen.getByText('مفعّل من إعدادات الجهاز.')).toBeTruthy();
  });

  it('a saved choice is applied at load, before the first paint (public/theme-init.js) and by applyMotion', () => {
    localStorage.setItem(MOTION_KEY, 'reduce');
    // eslint-disable-next-line no-new-func
    new Function(readFileSync(resolve(import.meta.dirname, '../../public/theme-init.js'), 'utf8'))();
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduce');
    document.documentElement.removeAttribute('data-motion');
    applyMotion(readMotion());
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduce');
  });

  it('the stylesheets still every animation and transition under data-motion="reduce"', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../../src/styles/components.css'), 'utf8');
    expect(css).toMatch(/html\[data-motion='reduce'\][^{]*\{[^}]*animation-duration:\s*0\.01ms !important;[^}]*transition-duration:\s*0\.01ms !important;/);
  });
});
