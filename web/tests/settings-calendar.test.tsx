// @vitest-environment happy-dom
import 'fake-indexeddb/auto';

import { act, render, screen } from '@testing-library/preact';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scopeTicket, writeCache } from '../src/data/cache';
import { clearLocalSessionData } from '../src/data/session';
import { getCalendar, resetCalendar, userToday } from '../src/lib/calendar';
import { applyCalendar, restoreCalendar, useCalendar } from '../src/settings/calendar';
import { settingsQueryKey } from '../src/settings/data';
import { closeDb, enqueue, listPending } from '../src/sync/outbox';

beforeEach(() => {
  closeDb();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
});

afterEach(() => {
  resetCalendar();
  closeDb();
});

function Today() {
  const { timeZone, weekStart } = useCalendar();
  return (
    <p data-testid="t">
      {timeZone} {weekStart} {userToday(new Date('2026-11-10T22:00:00Z'))}
    </p>
  );
}

describe('the calendar setting', () => {
  it('applying the settings of the server changes the day and draws what listens again', () => {
    render(<Today />);
    expect(screen.getByTestId('t').textContent).toBe('Asia/Riyadh sun 2026-11-11');
    act(() => {
      applyCalendar({ time_zone: 'America/Los_Angeles', week_start: 'mon' });
    });
    expect(screen.getByTestId('t').textContent).toBe('America/Los_Angeles mon 2026-11-10');
  });

  it('is restored at the next start from the saved settings reply', async () => {
    await writeCache(settingsQueryKey, { time_zone: 'Europe/London', week_start: 'sat' }, scopeTicket());
    await restoreCalendar();
    expect(getCalendar()).toEqual({ timeZone: 'Europe/London', weekStart: 'sat' });
  });

  it('ignores a saved value that is no zone and no week start', async () => {
    await writeCache(settingsQueryKey, { time_zone: 'Mars/Base', week_start: 'fri' }, scopeTicket());
    await restoreCalendar();
    expect(getCalendar()).toEqual({ timeZone: 'Asia/Riyadh', weekStart: 'sun' });
  });

  it("does not outlive the session: the next sign-in starts from the defaults, not this person's zone", async () => {
    applyCalendar({ time_zone: 'Europe/London', week_start: 'sat' });
    await clearLocalSessionData();
    expect(getCalendar()).toEqual({ timeZone: 'Asia/Riyadh', weekStart: 'sun' });
  });

  it("drops the zone of the person who left even when the next person arrives mid-clear, so the next one's events are not stamped with it", async () => {
    applyCalendar({ time_zone: 'Europe/London', week_start: 'sat' });
    let calls = 0;
    // The person changes after the first step: the clear stops there (M-B), the calendar must already be reset.
    await clearLocalSessionData(() => calls++ < 1);
    expect(getCalendar()).toEqual({ timeZone: 'Asia/Riyadh', weekStart: 'sun' });
    await enqueue('app_opened', {}, new Date('2026-11-10T22:00:00Z'));
    const [event] = await listPending();
    expect(event?.tz).toBe('Asia/Riyadh');
  });

  it('stamps a queued event with the zone of the person', async () => {
    applyCalendar({ time_zone: 'America/Los_Angeles', week_start: 'sun' });
    await enqueue('app_opened', {}, new Date('2026-11-10T22:00:00Z'));
    const [event] = await listPending();
    expect(event?.tz).toBe('America/Los_Angeles');
  });
});
