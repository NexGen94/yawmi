// Session transitions run one at a time (security re-review of PR 75, M-B). A sign-in, a pairing,
// a sign-out, the owner claim and the wipe of a refused session each change who this browser works
// for; run together, a late cleanup of an old session could erase the scope of the new one. Each
// runs inside `exclusive`, in the order it was asked for, and work that was decided for one session
// checks `scopeGeneration()` (sync/scope.ts) before it applies anything: if the person changed
// since, it does nothing.

let tail: Promise<unknown> = Promise.resolve();
let running = 0;

/** Run `work` after every transition asked for before it, and before any asked for after it. */
export function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = tail.then(
    async () => {
      running += 1;
      try {
        return await work();
      } finally {
        running -= 1;
      }
    },
    async () => {
      running += 1;
      try {
        return await work();
      } finally {
        running -= 1;
      }
    },
  );
  tail = run.catch(() => undefined);
  return run;
}

/** Resolves once every transition asked for so far has ended. */
export function transitionsSettled(): Promise<void> {
  return tail.then(() => undefined);
}

/** Whether a transition is running now (for tests and diagnostics). */
export function inTransition(): boolean {
  return running > 0;
}
