import { useEffect, useState } from 'preact/hooks';

import { onSingleKeysChange, SHORTCUT_GROUPS, SHORTCUTS, setSingleKeys, singleKeysOn } from '../../lib/shortcuts';
import { Keys } from '../../shell/ShortcutKeys';
import { Card } from '../../ui/Card';
import { Switch } from '../../ui/Switch';
import { sectionAnchor } from './sections';

/** «الاختصارات»: what the keyboard does (the same list as the dialog opened by «؟») and the device
 *  setting that turns the one-key ones off (WCAG 2.1.4). The keys are Latin letters and stay left to right. */
export function ShortcutsSection() {
  const [single, setSingle] = useState(singleKeysOn);
  useEffect(() => onSingleKeysChange(() => setSingle(singleKeysOn())), []);
  return (
    <Card title="الاختصارات" class="settings-card settings-shortcuts" id={sectionAnchor('shortcuts')}>
      <Switch
        checked={single}
        onChange={setSingleKeys}
        label="اختصارات الحرف الواحد"
        hint="تعمل المفاتيح التي بحرف واحد، مثل / وN وG ثم حرف. يبقى Ctrl+K عاملاً في الحالتين."
      />
      <dl class="shortcuts">
        {SHORTCUT_GROUPS.flatMap((group) =>
          SHORTCUTS.filter((s) => s.group === group.id).map((shortcut) => (
            <div key={shortcut.id} class="shortcut">
              <dt>
                <Keys shortcut={shortcut} />
              </dt>
              <dd>{shortcut.does}</dd>
            </div>
          )),
        )}
      </dl>
    </Card>
  );
}
