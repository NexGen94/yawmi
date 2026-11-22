// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onDayChange } from '../../src/lib/today';

// R-handover m-18: after the device slept past midnight the timer still waited for the old one; the
// page said yesterday until it fired. Coming back to the foreground now also arms the next midnight.
describe('onDayChange: coming back after sleep', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const show = (state: 'visible' | 'hidden'): void => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('tells the new day when the page is shown again, and waits for the midnight after it', () => {
    vi.setSystemTime(new Date('2026-11-10T10:00:00Z')); // 13:00 in Riyadh
    const calls: string[] = [];
    const stop = onDayChange((day) => calls.push(day));
    const set = vi.spyOn(globalThis, 'setTimeout');
    const clear = vi.spyOn(globalThis, 'clearTimeout');

    // the device sleeps through Riyadh midnight; the timer did not run
    vi.setSystemTime(new Date('2026-11-11T03:00:00Z')); // 06:00 on the 11th in Riyadh
    show('visible');

    expect(calls).toEqual(['2026-11-11']);
    expect(clear).toHaveBeenCalledTimes(1);
    // the next timer is for the midnight that follows (21:00Z that day), counted from now
    const next = Date.parse('2026-11-11T21:00:00Z') - Date.parse('2026-11-11T03:00:00Z') + 10;
    expect(set).toHaveBeenLastCalledWith(expect.any(Function), next);

    vi.advanceTimersByTime(next - 1000);
    expect(calls).toEqual(['2026-11-11']);
    vi.advanceTimersByTime(2000);
    expect(calls).toEqual(['2026-11-11', '2026-11-12']);
    stop();
  });

  it('a page that goes to the background arms nothing', () => {
    vi.setSystemTime(new Date('2026-11-10T10:00:00Z'));
    const stop = onDayChange(() => undefined);
    const set = vi.spyOn(globalThis, 'setTimeout');
    show('hidden');
    expect(set).not.toHaveBeenCalled();
    stop();
  });
});
