// What the first load needs of Web Push: the badge on the app icon (the home page) and dropping this
// browser's subscription when the person changes (data/session.ts). The subscription itself, asked for
// from a click in the settings, is push/enable.ts: kept apart, it stays out of the first load
// (tests/chunks.test.ts), and the home page's dynamic import of this module costs only these few lines.

/**
 * Drop this browser's push subscription (issue #66): when the person on this browser changes, the
 * previous person's reminders must stop here. The server forgets the endpoint when that person's
 * device is logged out; this unsubscribes the browser side, so the endpoint is dead for anyone.
 * The next person subscribes again from the settings (a click), with a new endpoint. Never throws.
 */
export async function dropPushHere(): Promise<void> {
  const drop = async (): Promise<void> => {
    if (typeof navigator === 'undefined' || navigator.serviceWorker === undefined) return;
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  };
  // Bounded (re-review 2, S-1): a push service that does not answer must not hold the transition.
  // The server-side logout has already removed the device's subscriptions; nothing is logged.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([drop(), new Promise<void>((resolve) => (timer = setTimeout(resolve, pushTimeouts.unsubscribeMs)))]);
  } catch {
    // no push here, or the browser refused: nothing was bound to it
  } finally {
    clearTimeout(timer);
  }
}

/** The time limit of `dropPushHere` and of the `unsubscribe()` of a rotation. Mutable for tests only. */
export const pushTimeouts = { unsubscribeMs: 5_000 };

/** Show `n` on the app icon (0 clears it) where the Badging API exists; silent elsewhere. */
export async function setBadge(n: number): Promise<void> {
  try {
    if (n > 0) await navigator.setAppBadge?.(n);
    else await navigator.clearAppBadge?.();
  } catch {
    // no badge permission or no API: the badge is a nicety
  }
}
