// One entry point for each overlay of the shell, as `openAsk()` is for «سؤال» (ask/controller.ts): the
// round «+», the «تسجيل عادة» button and the `N` shortcut call openQuickLog(); the foot of the side panel
// and the `?` shortcut call openShortcuts(). The host component (QuickLogHost, ShortcutsDialog) subscribes.

import { useEffect, useState } from 'preact/hooks';

function channel(): { fire(): void; on(cb: () => void): () => void } {
  const listeners = new Set<() => void>();
  return {
    fire: () => {
      for (const listener of [...listeners]) listener();
    },
    on: (cb) => {
      const listener = (): void => cb();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const quickLog = channel();
const shortcuts = channel();

export const openQuickLog = (): void => quickLog.fire();
/** Calls cb on every openQuickLog(). Returns the unsubscribe function. */
export const onQuickLogOpen = (cb: () => void): (() => void) => quickLog.on(cb);

export const openShortcuts = (): void => shortcuts.fire();
/** Calls cb on every openShortcuts(). Returns the unsubscribe function. */
export const onShortcutsOpen = (cb: () => void): (() => void) => shortcuts.on(cb);

// Whether the quick log is open. A page that shares its habits with it (shell/habits-share.ts) holds the
// same «تراجع» note as the quick log; while the quick log is open the note shows there only, so the
// person sees and hears it once.
let quickLogOpen = false;
const openListeners = new Set<() => void>();

/** Called by the quick log's host when it opens or closes. */
export function setQuickLogOpen(open: boolean): void {
  if (quickLogOpen === open) return;
  quickLogOpen = open;
  for (const listener of [...openListeners]) listener();
}

/** Whether the quick log is open now, kept up to date. */
export function useQuickLogOpen(): boolean {
  const [open, set] = useState(quickLogOpen);
  useEffect(() => {
    const update = (): void => set(quickLogOpen);
    openListeners.add(update);
    update();
    return () => {
      openListeners.delete(update);
    };
  }, []);
  return open;
}
