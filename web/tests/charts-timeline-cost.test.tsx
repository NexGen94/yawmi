// @vitest-environment happy-dom
import { render } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cycles, milestones, TODAY } from './helpers/goals-fixtures';

// R-handover m-18: the Umm al-Qura year starts were found by reading every one of the 1,888 days of the
// plan, with three formatToParts calls on each day of Muharram.
describe('Timeline: the cost of the Hijri year starts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('skips the 340 days after each year start, and reads a day once', async () => {
    vi.resetModules();
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    const { Timeline } = await import('../src/charts/Timeline');
    render(<Timeline cycles={cycles()} milestones={milestones()} today={TODAY} label="الخط الزمني" />);
    const calls = spy.mock.calls.length;
    // before: a reading for each of the 1,888 days of the plan (and three for each day of Muharram)
    expect(calls).toBeLessThan(700);
    expect(calls).toBeGreaterThan(0);
  });
});
