// When to try sending the outbox. No Background Sync (Safari has none): the app flushes at launch,
// when it comes back to the foreground, when it goes to the background or is closed (`hidden`,
// `pagehide`: a log made just before the phone is locked must not wait for the next launch), and
// when the connection returns. The notes not sent yet go right after the outbox (`flushAll`). Pages that read again when the connection returns wait for that
// flush first (`flushSettled`), so they do not show the server's copy from before the sync.

import { flushStoredNotes } from '../notes-thread/stored';
import { flush, sendLeaving } from './outbox';

/** The outbox, then the notes not sent yet (V2-P7): a note may be on a task the outbox is still carrying.
 *  The notes go even when the outbox flush failed; its error is the one reported. */
export async function flushAll(leaving: boolean): Promise<unknown> {
  let synced = false; // a sync that reached the server, the page staying: a note's 404 counts as a try
  try {
    const result = await flush(undefined, leaving ? sendLeaving : undefined);
    synced = !leaving && !result.offline;
    return result;
  } finally {
    await flushStoredNotes(synced); // the notes not sent yet (V2-P7), after the events: a task reaches the server first
  }
}

export interface FlushTriggerOptions {
  /**
   * Called with every failure of a triggered flush: above all `Unauthorized` (the session is gone,
   * the shell shows pairing), and also `RefreshError` or `BatchRejected`. Being offline is not a
   * failure (`flush` resolves with `offline: true`). The events stay queued either way, and the
   * next trigger tries again; a handler that throws is ignored.
   */
  onError?: (error: unknown) => void;
}

let active: (() => void) | null = null;
/** The last triggered flush, settled whatever its outcome. */
let last: Promise<void> = Promise.resolve();

/** Resolves once the last triggered flush has ended (sent, offline or failed). */
export function flushSettled(): Promise<void> {
  return last;
}

/**
 * Flush now, on every `visibilitychange` (to visible and to hidden), on `pagehide`, and on `online`. Returns the function that removes
 * the listeners. Calling it again while installed changes nothing and returns the same function
 * (the first options stay in force).
 */
export function installFlushTriggers(
  flushFn: (leaving: boolean) => Promise<unknown> = flushAll,
  options: FlushTriggerOptions = {},
): () => void {
  if (active !== null) return active;
  const { onError } = options;

  const report = (error: unknown): void => {
    try {
      onError?.(error);
    } catch {
      // a broken handler must not break the trigger
    }
  };
  // `leaving`: the page is going away (hidden, or `pagehide`), so the request must outlive it.
  const run = (leaving = false): void => {
    try {
      last = Promise.resolve(flushFn(leaving)).then(() => undefined, report);
    } catch (error) {
      // flushFn threw synchronously: same treatment
      report(error);
    }
  };
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible' || document.visibilityState === 'hidden') run(document.visibilityState === 'hidden');
  };
  const onPageHide = (): void => run(true);
  const onOnline = (): void => run();

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('online', onOnline);
  run();

  active = () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('online', onOnline);
    active = null;
  };
  return active;
}
