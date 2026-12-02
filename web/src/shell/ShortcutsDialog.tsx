import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { onShortcutsOpen } from './overlays';

/** Opens the shortcuts dialog when `openShortcuts()` is called (`?`, `؟`, the foot of the side panel).
 *  The dialog itself is a lazy chunk, loaded the first time it opens, so the modal primitives stay out
 *  of the first load (tests/chunks.test.ts). */
export function ShortcutsDialog() {
  const [open, setOpen] = useState(false);
  const [View, setView] = useState<ComponentType<{ onClose(): void }> | null>(null);

  useEffect(() => onShortcutsOpen(() => setOpen(true)), []);

  useEffect(() => {
    if (!open || View !== null) return;
    let alive = true;
    import('./ShortcutsView').then(
      (module) => alive && setView(() => module.ShortcutsView),
      () => alive && setOpen(false),
    );
    return () => {
      alive = false;
    };
  }, [open, View]);

  return open && View !== null ? <View onClose={() => setOpen(false)} /> : null;
}
