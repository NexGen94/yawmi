// @vitest-environment happy-dom
// W4 final round: a hook that shows the day must follow the person's calendar even when the calendar
// is put in force between the first render and the effect that subscribes (the app restores the saved
// calendar from IndexedDB without waiting for it). Before the fix the hook kept the Riyadh day until
// the next local midnight, because the subscription only reported changes that came after it.
import 'fake-indexeddb/auto';

import { cleanup, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useToday } from '../../src/goals/data';
import { useHabitsToday } from '../../src/habits/useHabitsToday';
import { resetCalendar, setCalendar } from '../../src/lib/calendar';
import { onDayChange } from '../../src/lib/today';
import { useDayData } from '../../src/pages/day/useDayData';
import { clearOutbox, closeDb } from '../../src/sync/outbox';
import { routeFetch } from '../helpers/today-fixtures';

vi.mock('../../src/sync/outbox', async (original) => ({
  ...(await original<typeof import('../../src/sync/outbox')>()),
  scheduleFlush: vi.fn(),
}));
vi.mock('../../src/push/subscribe', () => ({ setBadge: vi.fn(async () => undefined) }));

// 2026-11-10 12:00 UTC: 15:00 on 2026-11-10 in Riyadh (UTC+3), 02:00 on 2026-11-11 in Kiritimati (UTC+14).
const INSTANT = new Date('2026-11-10T12:00:00Z');
const ZONE = 'Pacific/Kiritimati';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  resetCalendar();
  vi.stubGlobal('fetch', vi.fn());
  routeFetch(globalThis.fetch as ReturnType<typeof vi.fn>, {});
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(INSTANT);
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  resetCalendar();
  await clearOutbox().catch(() => undefined);
  closeDb();
  vi.unstubAllGlobals();
});

describe('onDayChange with the day the caller shows', () => {
  it('reports at once when the person calendar already has another day', () => {
    setCalendar({ timeZone: ZONE });
    const seen: string[] = [];
    const stop = onDayChange((day) => seen.push(day), '2026-11-10');
    expect(seen).toEqual(['2026-11-11']);
    stop();
  });

  it('stays quiet when the caller already shows the person day', () => {
    setCalendar({ timeZone: ZONE });
    const seen: string[] = [];
    const stop = onDayChange((day) => seen.push(day), '2026-11-11');
    expect(seen).toEqual([]);
    stop();
  });

  it('does not report on subscribe when the caller gives no day (the old behaviour)', () => {
    setCalendar({ timeZone: ZONE });
    const seen: string[] = [];
    const stop = onDayChange((day) => seen.push(day));
    expect(seen).toEqual([]);
    stop();
  });
});

/** Puts the calendar in force during the first render, after the hook took its state and before its
 *  effects run: the window in which the app's calendar restore can land. */
function landsBetweenRenderAndEffect(): () => void {
  let landed = false;
  return () => {
    if (landed) return;
    landed = true;
    setCalendar({ timeZone: ZONE });
  };
}

describe('a hook that shows the day follows a calendar that lands between render and effect', () => {
  it('useToday (goals, focus, breath, review)', () => {
    const land = landsBetweenRenderAndEffect();
    function Probe() {
      const day = useToday();
      land();
      return <p data-testid="day">{day}</p>;
    }
    render(<Probe />);
    // `render` runs the effects and the state change they cause inside one `act`
    expect(screen.getByTestId('day').textContent).toBe('2026-11-11');
  });

  it('useHabitsToday (home, habits)', () => {
    const land = landsBetweenRenderAndEffect();
    function Probe() {
      const { day } = useHabitsToday();
      land();
      return <p data-testid="day">{day}</p>;
    }
    render(<Probe />);
    // `render` runs the effects and the state change they cause inside one `act`
    expect(screen.getByTestId('day').textContent).toBe('2026-11-11');
  });

  it('useDayData (the day page)', () => {
    const land = landsBetweenRenderAndEffect();
    function Probe() {
      const { day } = useDayData();
      land();
      return <p data-testid="day">{day}</p>;
    }
    render(<Probe />);
    // `render` runs the effects and the state change they cause inside one `act`
    expect(screen.getByTestId('day').textContent).toBe('2026-11-11');
  });
});
