// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearBreathRun, startBreathRun } from '../../src/breath/run';
import type { Cue } from '../../src/breath/sound';
import type { Phase } from '../../src/breath/timing';
import { liveDetail, pauseSession, resetSession, resumeRun } from '../../src/shell/session';

// The pacing of a breath is the shell's (V3-02 review): the tones follow the phases with no page mounted, and the bar
// says which phase it is. These tests mount nothing, as a person who is on another page.

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

const cue = () => ({ prime: vi.fn<() => void>(), play: vi.fn<(phase: Phase) => void>(), close: vi.fn<() => void>() }) satisfies Cue;

beforeEach(() => {
  localStorage.clear();
  resetSession();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-10T09:00:00Z'));
});
afterEach(() => {
  clearBreathRun();
  resetSession();
  vi.useRealTimers();
});

// the calm style at 6 breaths a minute: ten seconds a breath, four of them inhaling and six exhaling
const begin = (c: Cue | null) => startBreathRun({ pattern: 'calm', rate: 6, minutes: 1, cue: c });

describe('the tones of a breath with no page open', () => {
  it('play at the start and at every change of phase, on the clock of the phases', () => {
    const c = cue();
    begin(c);
    expect(c.play.mock.calls.map((call) => call[0])).toEqual(['inhale']);
    vi.advanceTimersByTime(4_100);
    expect(c.play.mock.calls.map((call) => call[0])).toEqual(['inhale', 'exhale']);
    vi.advanceTimersByTime(6_000);
    expect(c.play.mock.calls.map((call) => call[0])).toEqual(['inhale', 'exhale', 'inhale']);
  });

  it('are silent while paused, and go on from the phase it stands at on «استئناف»', async () => {
    const c = cue();
    begin(c);
    vi.advanceTimersByTime(5_000);
    await pauseSession();
    c.play.mockClear();
    vi.advanceTimersByTime(60_000);
    expect(c.play).not.toHaveBeenCalled();
    await resumeRun();
    expect(c.play).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(12_000);
    expect(c.play.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('stop at the planned end and when the run is cleared', () => {
    const c = cue();
    begin(c);
    vi.advanceTimersByTime(59_000);
    clearBreathRun();
    const before = c.play.mock.calls.length;
    vi.advanceTimersByTime(30_000);
    expect(c.play.mock.calls.length).toBe(before);
    expect(c.close).toHaveBeenCalled();
  });

  it('with the sound off (no cue) run nothing and say nothing', () => {
    expect(begin(null)).not.toBeNull();
    expect(() => vi.advanceTimersByTime(30_000)).not.toThrow();
  });
});

describe('the phase the bar shows', () => {
  it('is the words of the phase and how far into it, and nothing while paused', async () => {
    begin(null);
    vi.advanceTimersByTime(1_000);
    expect(liveDetail(Date.now())).toEqual({ text: 'شهيق', progress: 0.25 });
    vi.advanceTimersByTime(4_000);
    expect(liveDetail(Date.now())?.text).toBe('زفير');
    await pauseSession();
    expect(liveDetail(Date.now())).toBeNull();
  });
});
