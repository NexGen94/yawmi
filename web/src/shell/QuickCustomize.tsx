import { Dialog } from '../ui/Dialog';
import { Switch } from '../ui/Switch';
import { Icon } from './NavList';
import { canShow, MAX_VISIBLE, move, QUICK_ACTIONS, setShown, useRail, visibleActions } from './quick-actions';

// The «تخصيص» dialog of the quick rail: a switch and «أعلى»/«أسفل» per action, kept at once. A lazy chunk
// (QuickRail loads it the first time «تخصيص» is pressed) so the dialog and the switch stay out of the
// first load (tests/chunks.test.ts).

const UP = 'M6 14.5l6-6 6 6';
const DOWN = 'M6 9.5l6 6 6-6';

export function QuickCustomize({ onClose }: { onClose(): void }) {
  const { prefs, update } = useRail();
  const shown = visibleActions(prefs);
  return (
    <Dialog open title="تخصيص الاختصارات" onClose={onClose}>
      <p class="quick-note">يظهر في الشريط حتى {MAX_VISIBLE} اختصارات، ويُحفظ كل تغيير فور حدوثه.</p>
      <ul class="quick-rows" role="list">
        {prefs.order.map((id, at) => {
          const on = shown.includes(id);
          return (
            <li class="quick-row" key={id}>
              <Switch
                label={QUICK_ACTIONS[id].label}
                checked={on}
                disabled={!on && !canShow(prefs)}
                onChange={(next) => update(setShown(prefs, id, next))}
              />
              <button
                type="button"
                class="quick-move"
                aria-label={`${QUICK_ACTIONS[id].label}، أعلى`}
                title="أعلى"
                disabled={at === 0}
                onClick={() => update(move(prefs, id, 'up'))}
              >
                <Icon d={UP} />
              </button>
              <button
                type="button"
                class="quick-move"
                aria-label={`${QUICK_ACTIONS[id].label}، أسفل`}
                title="أسفل"
                disabled={at === prefs.order.length - 1}
                onClick={() => update(move(prefs, id, 'down'))}
              >
                <Icon d={DOWN} />
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
