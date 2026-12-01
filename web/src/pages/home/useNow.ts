import { useEffect, useState } from 'preact/hooks';

/** The current time, read again every minute: the part of the day (and so the next step and the group
 *  that is «الآن») changes while the page is open. */
export function useNow(everyMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
