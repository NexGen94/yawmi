// One entry point for each overlay of the shell, as `openAsk()` is for «سؤال» (ask/controller.ts): the
// round «+», the «تسجيل عادة» button and the `N` shortcut call openQuickLog(); the foot of the side panel
// and the `?` shortcut call openShortcuts(). The host component (QuickLogHost, ShortcutsDialog) subscribes.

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
