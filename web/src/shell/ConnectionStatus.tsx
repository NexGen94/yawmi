import { useEffect, useState } from 'preact/hooks';

const OFFLINE_NOTE = 'تُحفظ التسجيلات على الجهاز وتُرسل عند عودة الاتصال.';

/** Whether the browser says it is online; follows the two events. */
function useOnline(): boolean {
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

/** What offline means, in the header, where the sidebar has no room for the sentence: beside a rail (CSS shows
 *  it there) and, on a phone, in a row of its own that leads with the word, because under 380px the capsule
 *  holds a dot only. Hidden from assistive technology: the live region of `ConnectionStatus` says it. */
export function OfflineNote({ lead = false }: { lead?: boolean }) {
  return useOnline() ? null : (
    <p class="topbar-offline" aria-hidden="true">
      {lead ? `بلا اتصال · ${OFFLINE_NOTE}` : OFFLINE_NOTE}
    </p>
  );
}

// The connection state at the foot of the sidebar (in the top bar under 900px). A polite live
// region, so a screen reader hears the change without losing its place.
export function ConnectionStatus() {
  const online = useOnline();
  return (
    <p
      class="connection"
      role="status"
      aria-live="polite"
      data-state={online ? 'online' : 'offline'}
      title={online ? 'متصل' : 'بلا اتصال'}
    >
      <span class="connection-dot" aria-hidden="true" />
      <span class="connection-label">{online ? 'متصل' : 'بلا اتصال'}</span>
      {online ? null : <span class="connection-note">{OFFLINE_NOTE}</span>}
    </p>
  );
}
