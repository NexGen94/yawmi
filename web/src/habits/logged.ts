// Every `useHabitsToday()` keeps its own overlay of the outbox. Two of them on one screen (the quick log
// over the habits page, a page beside the desk panel) are two readers of the same outbox: a log made through
// one is invisible to the other until it remounts, and a log is the day's total, so the other's next
// «+1» would overwrite it. After each log or take-back an instance says so here, and the others read the
// outbox again. The signal carries only who sent it (so a sender does not read twice); the events
// themselves stay in the outbox, the one source of truth.

type Listener = (from: object) => void;

const listeners = new Set<Listener>();

/** An instance made or took back a log: the others read the outbox again. */
export function emitHabitsLogged(from: object): void {
  for (const listener of [...listeners]) listener(from);
}

/** Listens until the returned function is called. */
export function onHabitsLogged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
