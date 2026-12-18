import { navigate } from '../lib/navigate';

// One entry point for «سؤال»: the header button and the mobile capsule call openAsk(). The side
// panel (task 20) subscribes with onAskOpen. Until something subscribes, the /ask page opens.
const listeners = new Set<() => void>();

export function openAsk(): void {
  if (listeners.size === 0) {
    navigate('/ask');
    return;
  }
  for (const listener of [...listeners]) listener();
}

/** Calls cb on every openAsk(). Returns the unsubscribe function. */
export function onAskOpen(cb: () => void): () => void {
  const listener = (): void => cb();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The memory of the assistant (its conversation, a lazy chunk) registers how to empty itself; the shell calls
// endAsk() when it goes away, so nothing of one mount reaches the next (V3-10A).
const enders = new Set<() => void>();

/** Calls cb on every endAsk(). Returns the unsubscribe function. */
export function onAskEnd(cb: () => void): () => void {
  enders.add(cb);
  return () => {
    enders.delete(cb);
  };
}

export function endAsk(): void {
  for (const ender of [...enders]) ender();
}
