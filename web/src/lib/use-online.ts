// Whether the browser says it is online. Apart from goals/data.ts, which the first load reads for the goals, because
// only lazy pages ask (the first-load budget, tests/first-load-split.test.ts).

import { useEffect, useState } from 'preact/hooks';

/** Whether the browser says it is online (and when that changes). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = (): void => setOnline(true);
    const down = (): void => setOnline(false);
    addEventListener('online', up);
    addEventListener('offline', down);
    return () => {
      removeEventListener('online', up);
      removeEventListener('offline', down);
    };
  }, []);
  return online;
}

