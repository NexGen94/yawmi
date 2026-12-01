import { useEffect, useState } from 'preact/hooks';

import { onSingleKeysChange, SHORTCUT_GROUPS, SHORTCUTS, singleKeysOn } from '../lib/shortcuts';
import { Dialog } from '../ui/Dialog';
import { Keys } from './ShortcutKeys';

/** «الاختصارات»: what the keyboard does. It lists the shortcuts that exist and nothing else; it is an
 *  information dialog, not a command palette. A lazy chunk (ShortcutsDialog.tsx loads it on first open). */
export function ShortcutsView({ onClose }: { onClose(): void }) {
  const [single, setSingle] = useState(singleKeysOn);
  useEffect(() => onSingleKeysChange(() => setSingle(singleKeysOn())), []);
  return (
    <Dialog open title="الاختصارات" onClose={onClose}>
      <p class="sc-note">
        {single
          ? 'لوحة المفاتيح، على الحاسوب. يفتح المفتاح ؟ هذه النافذة في أي وقت.'
          : 'اختصارات الحرف الواحد موقوفة على هذا الجهاز، ويبقى Ctrl+K عاملاً.'}
      </p>
      {SHORTCUT_GROUPS.map((group) => (
        <section key={group.id} class="sc-group" aria-labelledby={`sc-${group.id}`}>
          <h3 id={`sc-${group.id}`} class="sc-heading">
            {group.title}
          </h3>
          <ul class="sc-list" role="list">
            {SHORTCUTS.filter((s) => s.group === group.id).map((shortcut) => (
              <li key={shortcut.id} class="sc-row">
                <span class="sc-does">{shortcut.does}</span>
                {shortcut.single && !single && <span class="sc-off">موقوف</span>}
                <Keys shortcut={shortcut} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Dialog>
  );
}
