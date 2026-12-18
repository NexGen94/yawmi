// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearBreathRun, startBreathRun } from '../../src/breath/run';
import { pauseSession, resetSession, startRun } from '../../src/shell/session';
import { SessionBar } from '../../src/shell/SessionBar';

// The bar of a breath says which phase it is in, and how far, with no page of the breath open (V3-02 review).

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));

beforeEach(() => {
  localStorage.clear();
  resetSession();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-10T09:00:00Z'));
});
afterEach(() => {
  cleanup();
  clearBreathRun();
  resetSession();
  vi.useRealTimers();
});

const bar = (): HTMLElement | null => screen.queryByRole('region', { name: 'جلسة جارية' });

describe('the phase on the session bar', () => {
  it('shows «شهيق» then «زفير» with a track that fills, and nothing of it while paused', async () => {
    startBreathRun({ pattern: 'calm', rate: 6, minutes: 5, cue: null });
    render(<SessionBar path="/tasks" />);
    await act(async () => {
      vi.advanceTimersByTime(2_100);
    });
    expect(bar()?.querySelector('.sess-phase-word')?.textContent).toBe('شهيق');
    const fill = bar()?.querySelector<HTMLElement>('.sess-phase-fill');
    expect(Number(fill?.style.getPropertyValue('--p'))).toBeGreaterThan(0.4);
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    expect(bar()?.querySelector('.sess-phase-word')?.textContent).toBe('زفير');
    await act(async () => {
      await pauseSession();
    });
    expect(bar()?.querySelector('.sess-phase')).toBeNull();
    expect(bar()?.querySelector('.sess-left')?.textContent).toBe('متوقفة مؤقتاً');
  });

  it('is not drawn for a session that has no phases', async () => {
    startRun({ kind: 'meditate', startedAt: new Date().toISOString(), plannedMinutes: 5 }, { finish: () => undefined, drop: () => undefined });
    render(<SessionBar path="/tasks" />);
    await act(async () => {
      vi.advanceTimersByTime(1_100);
    });
    expect(bar()).not.toBeNull();
    expect(bar()?.querySelector('.sess-phase')).toBeNull();
  });
});
