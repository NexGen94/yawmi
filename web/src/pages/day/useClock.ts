import { useEffect, useState } from 'preact/hooks';

import { offsetMsAt } from '../../lib/calendar';

const MS_PER_DAY = 86_400_000;
const MS_PER_MINUTE = 60_000;

/** The minute of the day (0 to 1439) of `now` on the person's clock (their zone setting, never the browser's). */
export function minuteOfDay(now: Date): number {
  const ms = now.getTime();
  const local = (((ms + offsetMsAt(ms)) % MS_PER_DAY) + MS_PER_DAY) % MS_PER_DAY;
  return Math.floor(local / MS_PER_MINUTE);
}

/** The time, read again every minute while the page is open: «الآن» and the line of the hour move with it. */
export function useClock(everyMs = MS_PER_MINUTE): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
