// C-48 (D-151): the Sentry SDK is too large for the first-load budget, so it loads only when an
// error happens. Until then this listener keeps the first errors (at most MAX_QUEUED), and the first
// one starts the import; once the SDK runs, the queue is handed to it and the listener steps aside
// (the SDK's own global handlers catch every later error). main.tsx installs it only in a build with
// VITE_ERROR_DSN.

export const MAX_QUEUED = 10;

/** What the SDK module offers the queue: start, then report the errors that came before it. */
export interface Tracker {
  startErrorTracking(dsn: string): boolean;
  report(error: unknown): void;
}

/** Listens on `target` for errors and unhandled rejections; the first one calls `load` once. */
export function queueErrorsUntilLoaded(target: EventTarget, dsn: string, load: () => Promise<Tracker>): void {
  const queued: unknown[] = [];
  let loading = false;

  const keep = (error: unknown): void => {
    if (queued.length < MAX_QUEUED) queued.push(error);
    if (loading) return;
    loading = true;
    load().then(
      (tracker) => {
        target.removeEventListener('error', onError);
        target.removeEventListener('unhandledrejection', onRejection);
        if (!tracker.startErrorTracking(dsn)) return;
        for (const item of queued.splice(0)) tracker.report(item);
      },
      () => {
        // The chunk could not load (offline): reporting stays off for this page, nothing else changes.
        target.removeEventListener('error', onError);
        target.removeEventListener('unhandledrejection', onRejection);
      },
    );
  };
  const onError = (event: Event): void => keep((event as ErrorEvent).error ?? (event as ErrorEvent).message);
  const onRejection = (event: Event): void => keep((event as PromiseRejectionEvent).reason);

  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
}
