import { useCallback, useEffect, useState } from 'preact/hooks';

import { fmt } from '../lib/format';
import { flush, lastRefusal, listQuarantined, onOutboxChange, type QuarantinedEvent, requeue } from '../sync/outbox';
import { Button } from '../ui/Button';

interface Shown {
  /** Events the server refused one by one, kept apart on this device. */
  held: number;
  /** The last flush was refused as a whole; its events are still queued. */
  refused: boolean;
}

/** What the /day forms save. The page tells a refused one itself, under the save it belongs to, with
 *  the reason and its own «إعادة المحاولة»: on /day the shell's notice leaves these out, so a refusal
 *  is told once (R-handover M-6 follow-up). */
const TOLD_ON_DAY = new Set<string>(['journal_saved', 'mood_logged', 'day_closed', 'confounder_tagged']);

/** The shell's notice about what the server would not take (R-handover M-6). Before it, a refused
 *  event was told only on /day, under the save it belonged to; anywhere else it was silent. It shows
 *  on every page, says the words are still on this device, and offers to send them again. */
export function SyncAlert({ onDayPage = false }: { onDayPage?: boolean }) {
  const [shown, setShown] = useState<Shown>({ held: 0, refused: false });

  const mine = useCallback((event: QuarantinedEvent): boolean => !(onDayPage && TOLD_ON_DAY.has(event.type)), [onDayPage]);

  const read = useCallback(async (): Promise<void> => {
    let held = 0;
    try {
      held = (await listQuarantined()).filter(mine).length;
    } catch {
      // no database (a private window): nothing is held either
    }
    setShown({ held, refused: lastRefusal() !== null });
  }, [mine]);

  useEffect(() => {
    let alive = true;
    const update = (): void => {
      if (alive) void read();
    };
    update();
    const stop = onOutboxChange(update);
    return () => {
      alive = false;
      stop();
    };
  }, [read]);

  const sendAgain = async (): Promise<void> => {
    try {
      const held = (await listQuarantined()).filter(mine);
      await Promise.all(held.map((event) => requeue(event.id)));
      await flush();
    } catch {
      // the notice reads the outbox again below and says what is still held
    }
    await read();
  };

  if (shown.held === 0 && !shown.refused) return <p class="visually-hidden" role="status" />;
  const text =
    shown.held > 0
      ? `تسجيلات رفضها الخادم: ${fmt.num(shown.held)}. هي محفوظة على هذا الجهاز ولم تُحذف.`
      : 'تعذّر إرسال التسجيلات: رفضها الخادم. هي محفوظة على هذا الجهاز ولم تُحذف.';
  return (
    <p class="sync-alert" role="status">
      <span>{text}</span>
      <Button onClick={() => void sendAgain()}>{shown.held > 0 ? 'إعادة الإرسال' : 'إعادة المحاولة'}</Button>
    </p>
  );
}
