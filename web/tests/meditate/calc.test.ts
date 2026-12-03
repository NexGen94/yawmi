import { describe, expect, it } from 'vitest';

import type { BreathSessionOut } from '../../src/breath/calc';
import { meditationPayload, sessionSeconds, weekDays, weekMinutes, weekSessions } from '../../src/meditate/calc';

const START = Date.parse('2026-11-10T09:00:00Z');

describe('meditationPayload', () => {
  it('a session that ran its plan is completed, ends at start plus the plan, with the practice «silent»', () => {
    const p = meditationPayload({ startedMs: START, elapsedMs: 600_000, plannedSeconds: 600, feeling: 'calmer' });
    expect(p).toEqual({
      practice: 'silent',
      started_at: '2026-11-10T09:00:00.000Z',
      ended_at: '2026-11-10T09:10:00.000Z',
      duration_seconds: 600,
      completed: true,
      feeling: 'calmer',
    });
  });

  it('one that ends early is not completed and counts the seconds it lasted', () => {
    const p = meditationPayload({ startedMs: START, elapsedMs: 119_600, plannedSeconds: 600, feeling: null });
    expect(p.duration_seconds).toBe(120);
    expect(p.completed).toBe(false);
    expect(p.feeling).toBeNull();
  });

  it('a tab that slept is not a longer session: the plan is the cap, and no session passes an hour', () => {
    expect(sessionSeconds(3_600_000, 300)).toBe(300);
    expect(sessionSeconds(10_000_000, 7200)).toBe(3600);
    expect(sessionSeconds(Number.NaN, 300)).toBe(0);
    expect(sessionSeconds(-5000, 300)).toBe(0);
  });
});

function session(day: string, seconds: number, kind: 'breath' | 'meditation' = 'meditation'): BreathSessionOut {
  return {
    id: `${day}-${seconds}-${kind}`,
    day,
    started_at: `${day}T09:00:00Z`,
    ended_at: null,
    pattern: 'silent',
    breaths_per_min: null,
    duration_seconds: seconds,
    completed: true,
    feeling: null,
    kind,
  };
}

describe('the week', () => {
  const list = [session('2026-11-08', 600), session('2026-11-10', 330), session('2026-11-10', 90), session('2026-11-03', 1200), session('2026-11-09', 900, 'breath')];

  it('counts only the meditation sessions of the week of today (the week starts on Sunday here)', () => {
    expect(weekSessions(list, '2026-11-10', 'sun')).toHaveLength(3);
    expect(weekMinutes(list, '2026-11-10', 'sun')).toBe(17); // 1020 seconds
    expect(weekDays(list, '2026-11-10', 'sun')).toBe(2);
  });

  it('follows the week start of the person: with Monday the Sunday session is last week', () => {
    expect(weekMinutes(list, '2026-11-10', 'mon')).toBe(7); // 420 seconds
  });

  it('is zero with nothing, never NaN', () => {
    expect(weekMinutes([], '2026-11-10', 'sun')).toBe(0);
  });
});
