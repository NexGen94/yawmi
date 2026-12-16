import { useEffect, useState } from 'preact/hooks';

import { fmt } from '../lib/format';
import { onOutboxChange, pending } from '../sync/outbox';
import { Icon } from '../ui/Icon';
import { cloud, wifioff } from '../ui/icons';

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
 *  holds a dot only; with `strip`, a line under the top bar on a desktop or a rail (the sidebar's own sentence is hidden there). Hidden from assistive technology: the live region of `ConnectionStatus` says it. */
export function OfflineNote({ lead = false, strip = false }: { lead?: boolean; strip?: boolean }) {
  return useOnline() ? null : (
    <p class={strip ? 'topbar-offline offline-strip' : 'topbar-offline'} aria-hidden="true">
      {lead ? `بلا اتصال · ${OFFLINE_NOTE}` : OFFLINE_NOTE}
    </p>
  );
}

/** How many events wait in the outbox on this device. Read on mount, when the outbox says it changed, when the
 *  connection changes, and every few seconds (an event queued does not call the outbox's listeners). */
export function usePendingCount(): number {
  const online = useOnline();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const read = (): void => {
      void pending()
        .then((n) => alive && setCount(n))
        .catch(() => undefined);
    };
    read();
    const stop = onOutboxChange(read);
    const timer = setInterval(read, 5000);
    return () => {
      alive = false;
      stop();
      clearInterval(timer);
    };
  }, [online]);
  return count;
}

/** The save state in the top bar (D-172): «محفوظ» with the cloud, or «بلا اتصال» with the crossed signal, and how many
 *  events wait to be sent. Plain text: the live region of `ConnectionStatus` is the one a screen reader hears. */
export function SaveStatus() {
  const online = useOnline();
  const waiting = usePendingCount();
  const queue = `${fmt.num(waiting)} بانتظار الإرسال`;
  const text = online ? (waiting > 0 ? queue : 'محفوظ') : waiting > 0 ? `بلا اتصال · ${queue}` : 'بلا اتصال';
  return (
    <span class="tb-sync" data-state={online ? 'online' : 'offline'} title={online ? undefined : OFFLINE_NOTE}>
      <Icon icon={online ? cloud : wifioff} size={16} />
      {text}
    </span>
  );
}

// The connection state at the foot of the sidebar (in the top bar under 900px). A polite live
// region, so a screen reader hears the change without losing its place. It says how many events wait to be sent.
export function ConnectionStatus() {
  const online = useOnline();
  const waiting = usePendingCount();
  const label = online ? 'متصل' : 'بلا اتصال';
  const count = waiting > 0 ? `${fmt.num(waiting)} بانتظار الإرسال` : online ? 'كل شيء محفوظ' : 'كل شيء على الجهاز';
  return (
    <p
      class="connection"
      role="status"
      aria-live="polite"
      data-state={online ? 'online' : 'offline'}
      title={`${label} · ${count}`}
    >
      <span class="connection-dot" aria-hidden="true" />
      <span class="connection-label">{label}</span>
      <span class="connection-count" data-waiting={waiting > 0 ? '' : undefined}>{`· ${count}`}</span>
      {online ? null : <span class="connection-note">{OFFLINE_NOTE}</span>}
      {/* the capsule of a phone shows the number alone, when something waits (the sentence above stays in the live region) */}
      {waiting > 0 && (
        <span class="connection-badge" aria-hidden="true">
          {fmt.num(waiting)}
        </span>
      )}
    </p>
  );
}
