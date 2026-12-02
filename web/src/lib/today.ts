import { useEffect, useState } from 'preact/hooks';

import type { Day } from '../domain/types';
import { getTimeZone, msToLocalMidnight, subscribeCalendar, userToday } from './calendar';

export { userToday } from './calendar';

/**
 * Calls `cb(newDay)` whenever midnight arrives in the person's own time zone while the page is open,
 * and when the person changes their zone (their day may change with it). Returns an unsubscribe
 * function that cleans up the timer and event listeners.
 *
 * `shown` is the day the caller is showing. Subscribing brings the caller up to date: when the
 * person's day already differs from `shown` (the saved calendar can land between the caller's first
 * render and the effect that subscribes, and nothing would change after that), `cb` is called once
 * at once. Without `shown` only later changes are reported.
 */
export function onDayChange(cb: (day: Day) => void, shown?: Day): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let currentDay = shown ?? userToday();

  function check(): void {
    const nextDay = userToday();
    if (nextDay !== currentDay) {
      currentDay = nextDay;
      cb(currentDay);
    }
  }

  function schedule() {
    if (timer !== null) clearTimeout(timer);
    // +10ms safety buffer so we safely cross into the new day (a daylight saving change before it is
    // already in `msToLocalMidnight`).
    const delay = Math.max(msToLocalMidnight(Date.now(), getTimeZone()) + 10, 50);
    timer = setTimeout(() => {
      check();
      schedule();
    }, delay);
  }

  schedule();
  check();

  const onVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      check();
      // A device that slept keeps the timer it had, counted in awake time: arm the next midnight again
      // from now, so the page does not wait for the old one (R-handover m-18).
      schedule();
    }
  };

  const unsubscribeCalendar = subscribeCalendar(() => {
    check();
    schedule();
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  return () => {
    unsubscribeCalendar();
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
  };
}

/** The day of the person (their time zone and the calendar they chose), moving to the next one at
 *  midnight and when the calendar changes, without a reload. The one hook behind every page's day. */
export function useToday(): Day {
  const [day, setDay] = useState<Day>(() => userToday());
  // `day` here is the one of the first render: the subscription brings it up to date if the calendar
  // changed since (see `onDayChange`)
  useEffect(() => onDayChange(setDay, day), []);
  return day;
}
