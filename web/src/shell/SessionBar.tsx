import { useEffect, useState } from 'preact/hooks';

import { useStoredSession } from '../focus/data';
import { loadSession } from '../focus/timer';
import { fmt } from '../lib/format';

/** The minutes left of the planned time, or null once they have passed. */
function minutesLeft(startedAt: string, plannedMinutes: number, now: number): number | null {
  const rest = Math.ceil((Date.parse(startedAt) + plannedMinutes * 60_000 - now) / 60_000);
  return rest > 0 ? rest : null;
}

/** «جلسة تركيز جارية»: a link back to the focus page while a session runs on this device. In the wide header
 *  (`header`) or just above the bottom bar on a phone (`bar`). The time left comes from the stored record
 *  (the start and the planned minutes) and is left out once the plan has passed. Not drawn on /focus itself,
 *  nor for a session whose end is frozen (that one is «جلسة تركيز بلا حفظ» in the quick access). The shell mounts
 *  it with the path as its key, so it reads the device again on every page. */
export function SessionBar({ path, place }: { path: string; place: 'header' | 'bar' }) {
  const mark = useStoredSession();
  const [remaining, setRemaining] = useState<number | null>(null);

  useEffect(() => {
    if (mark !== 'running') return;
    let alive = true;
    const read = (): void => {
      void loadSession()
        .then((session) => {
          if (alive && session !== null) setRemaining(minutesLeft(session.startedAt, session.plannedMinutes, Date.now()));
        })
        .catch(() => undefined);
    };
    read();
    const timer = setInterval(read, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [mark]);

  if (mark !== 'running' || path === '/focus') return null;
  return (
    <a class={`session-bar session-bar-${place}`} href="/focus">
      <span class="session-dot" aria-hidden="true" />
      <span>جلسة تركيز جارية</span>
      {remaining !== null && <span class="session-left">{`· باقي ${fmt.count(remaining, 'minute')}`}</span>}
    </a>
  );
}
