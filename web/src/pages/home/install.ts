import { useEffect, useState } from 'preact/hooks';

// The install invitation (D-106, m14): never on entry. The device state goes idle, then offered after the
// first tick ever on this device, then dismissed. It lives in localStorage (this device only) inside try/catch,
// and in memory for a storage that cannot be written. When the browser offers its own prompt
// (beforeinstallprompt) the card also gets «تثبيت».

export type InstallState = 'idle' | 'offered' | 'dismissed';

const KEY = 'yawmi.install';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

let memory: InstallState | null = null;
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = (): void => {
  for (const listener of [...listeners]) listener();
};

export function readInstall(): InstallState {
  if (memory !== null) return memory;
  try {
    const value = localStorage.getItem(KEY);
    return value === 'offered' || value === 'dismissed' ? value : 'idle';
  } catch {
    return 'idle';
  }
}

function write(state: InstallState): void {
  memory = state;
  try {
    localStorage.setItem(KEY, state);
  } catch {
    /* storage blocked: for this visit only */
  }
  notify();
}

/** The person ticked a habit: the first time on this device, the invitation is offered. */
export function markTicked(): void {
  if (readInstall() === 'idle') write('offered');
}

export function dismissInstall(): void {
  write('dismissed');
}

/** Whether the app already runs as an installed app. */
export function isStandalone(): boolean {
  try {
    if (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) return true;
  } catch {
    /* no matchMedia */
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

if (typeof window !== 'undefined') {
  // The browser offers its prompt early; it is kept for the card (the default mini-bar is not wanted).
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    notify();
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    write('dismissed');
  });
}

export interface InstallView {
  state: InstallState;
  standalone: boolean;
  /** The browser gave its prompt: «تثبيت» can show. */
  canPrompt: boolean;
  prompt(): Promise<void>;
  dismiss(): void;
}

export function useInstall(): InstallView {
  const [, rerender] = useState(0);
  useEffect(() => {
    const listener = (): void => rerender((n) => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return {
    state: readInstall(),
    standalone: isStandalone(),
    canPrompt: deferred !== null,
    prompt: async () => {
      const event = deferred;
      if (event === null) return;
      deferred = null;
      notify();
      await event.prompt();
    },
    dismiss: dismissInstall,
  };
}

/** Test hook: forget the memory and the stored prompt. */
export function resetInstallForTests(): void {
  memory = null;
  deferred = null;
}
