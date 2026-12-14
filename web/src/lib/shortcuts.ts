// The keyboard shortcuts of the app: ONE list. lib/keys.ts installs exactly these, the shortcuts
// dialog (shell/ShortcutsDialog.tsx) and the settings section (pages/settings/ShortcutsSection.tsx)
// draw exactly these, and the navigation (shell/nav.ts) takes its letters from here. Nothing is
// listed that the shell does not do.
//
// Matched on KeyboardEvent.code (the physical key), never on key: on the Arabic layout K types «ن» and
// / types «ظ». `?` and `؟` are the same physical key with Shift.

export interface Shortcut {
  readonly id: string;
  /** The group the dialog puts it in. */
  readonly group: 'nav' | 'act';
  /** The keys as shown. */
  readonly keys: readonly string[];
  /** `sequence`: pressed one after the other; `chord`: held together; `alt`: either one; `single`: one key. */
  readonly kind: 'sequence' | 'chord' | 'alt' | 'single';
  /** What it does, as a verbal noun. */
  readonly does: string;
  /** A one-key shortcut: the device setting «اختصارات الحرف الواحد» turns it off (WCAG 2.1.4). */
  readonly single: boolean;
  /** For `G …`: the page it goes to and the second key's code. */
  readonly href?: string;
  readonly code?: string;
}

export const SHORTCUT_GROUPS: readonly { readonly id: 'nav' | 'act'; readonly title: string }[] = [
  { id: 'nav', title: 'التنقل' },
  { id: 'act', title: 'الفعل' },
];

export const SHORTCUTS: readonly Shortcut[] = [
  { id: 'go-home', group: 'nav', keys: ['G', 'H'], kind: 'sequence', does: 'الرئيسية', single: true, href: '/', code: 'KeyH' },
  { id: 'go-day', group: 'nav', keys: ['G', 'D'], kind: 'sequence', does: 'اليوم', single: true, href: '/day', code: 'KeyD' },
  { id: 'go-habits', group: 'nav', keys: ['G', 'A'], kind: 'sequence', does: 'العادات', single: true, href: '/habits', code: 'KeyA' },
  { id: 'go-tasks', group: 'nav', keys: ['G', 'T'], kind: 'sequence', does: 'المهام', single: true, href: '/tasks', code: 'KeyT' },
  { id: 'go-goals', group: 'nav', keys: ['G', 'O'], kind: 'sequence', does: 'الأهداف', single: true, href: '/goals', code: 'KeyO' },
  { id: 'go-calendar', group: 'nav', keys: ['G', 'C'], kind: 'sequence', does: 'التقويم', single: true, href: '/calendar', code: 'KeyC' },
  { id: 'go-week', group: 'nav', keys: ['G', 'W'], kind: 'sequence', does: 'هذا الأسبوع', single: true, href: '/week', code: 'KeyW' },
  { id: 'quick-log', group: 'act', keys: ['N'], kind: 'single', does: 'تسجيل عادة، على الشاشات العريضة', single: true },
  { id: 'ask-chord', group: 'act', keys: ['Ctrl', 'K'], kind: 'chord', does: 'سؤال، من أي مكان', single: false },
  { id: 'ask-slash', group: 'act', keys: ['/'], kind: 'single', does: 'سؤال، خارج الحقول', single: true },
  { id: 'shortcuts', group: 'act', keys: ['?', '؟'], kind: 'alt', does: 'هذه النافذة', single: true },
];

/** The word between two keys: «ثم» for a sequence, «أو» for alternatives, «+» for a chord. */
export function keySeparator(shortcut: Shortcut): string {
  return shortcut.kind === 'sequence' ? 'ثم' : shortcut.kind === 'alt' ? 'أو' : '+';
}

/** The keys of the «G …» shortcut that goes to `href`, for the letters beside a navigation item. */
export function keysFor(href: string): readonly string[] | undefined {
  return SHORTCUTS.find((s) => s.href === href)?.keys;
}

// ---- the device setting «اختصارات الحرف الواحد» (on by default) ----

const STORE_KEY = 'yawmi.single-keys';
const CHANGED = 'yawmi:single-keys';
let memory: boolean | null = null;

/** Whether the one-key shortcuts work on this device. Storage that cannot be read leaves them on. */
export function singleKeysOn(): boolean {
  if (memory !== null) return memory;
  try {
    return localStorage.getItem(STORE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSingleKeys(on: boolean): void {
  memory = on;
  try {
    if (on) localStorage.removeItem(STORE_KEY);
    else localStorage.setItem(STORE_KEY, '0');
  } catch {
    /* storage blocked: for this visit only */
  }
  dispatchEvent(new Event(CHANGED));
}

/** Calls `cb` when the setting changes. Returns the unsubscribe function. */
export function onSingleKeysChange(cb: () => void): () => void {
  addEventListener(CHANGED, cb);
  return () => removeEventListener(CHANGED, cb);
}

/** Test hook: forget the in-memory value so the next read goes to storage. */
export function resetSingleKeysMemory(): void {
  memory = null;
}
