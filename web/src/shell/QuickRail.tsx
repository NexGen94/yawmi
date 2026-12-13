import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { useFavorites } from '../data/favorites';
import { Drawer } from '../ui/Drawer';
import { Icon } from './NavList';
import { FAVORITE_ICONS, favoriteHref } from './nav';
import { QUICK_ACTIONS, type QuickActionId, useRail, visibleActions } from './quick-actions';
import { TWO_COLUMNS, useMedia, WIDE } from './useMedia';

// The quick-action rail (D-158 م1). From 1200px a column of emoji links at the inline end, opposite the
// side panel; under it one floating «اختصارات» that opens a drawer with the same links. Both end in
// «تخصيص»: a dialog with a switch and «أعلى»/«أسفل» per action, kept at once. The emoji is decoration (the
// name is the label); this is the one place the emoji stand in for icons.

const SLIDERS = 'M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9M15 5.5v4M9 14.5v4';
const BOLT = 'M13 3.5 6.5 13H12l-1 7.5L17.5 11H12z';

/** The dialog is a lazy chunk, fetched the first time «تخصيص» is pressed (a failed fetch closes the ask). */
function useCustomizeView(wanted: boolean, giveUp: () => void): ComponentType<{ onClose(): void }> | null {
  const [View, setView] = useState<ComponentType<{ onClose(): void }> | null>(null);
  useEffect(() => {
    if (!wanted || View !== null) return;
    let alive = true;
    import('./QuickCustomize').then(
      (module) => alive && setView(() => module.QuickCustomize),
      () => alive && giveUp(),
    );
    return () => {
      alive = false;
    };
  }, [wanted, View]);
  return View;
}

function Actions({ ids }: { ids: readonly QuickActionId[] }) {
  return ids.map((id) => {
    const { emoji, label, href } = QUICK_ACTIONS[id];
    return (
      <a key={id} class="quick-btn quick-icon" href={href} aria-label={label} title={label}>
        <span class="quick-emoji" aria-hidden="true">
          {emoji}
        </span>
      </a>
    );
  });
}

function Favorites({ onGo }: { onGo(): void }) {
  const list = useFavorites();
  if (list.length === 0) return null;
  return (
    <section class="quick-favorites" aria-labelledby="quick-fav-heading">
      <h3 id="quick-fav-heading" class="quick-heading">
        المفضلة
      </h3>
      <ul class="quick-list" role="list">
        {list.map((f) => (
          <li key={`${f.kind}:${f.ref}`}>
            <a class="quick-btn quick-link" href={favoriteHref(f)} onClick={onGo}>
              <Icon d={FAVORITE_ICONS[f.kind]} />
              <span class="quick-text">{f.title}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function QuickRail() {
  const twoColumns = useMedia(TWO_COLUMNS);
  const wide = useMedia(WIDE);
  const { prefs } = useRail();
  const [drawer, setDrawer] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const View = useCustomizeView(customizing, () => setCustomizing(false));
  const ids = visibleActions(prefs);

  if (twoColumns) {
    return (
      <>
        <aside class="quick-rail" aria-label="اختصارات سريعة">
          <Actions ids={ids} />
          <button type="button" class="quick-btn quick-customize" aria-label="تخصيص" title="تخصيص" aria-haspopup="dialog" onClick={() => setCustomizing(true)}>
            <Icon d={SLIDERS} />
          </button>
        </aside>
        {customizing && View !== null && <View onClose={() => setCustomizing(false)} />}
      </>
    );
  }

  return (
    <>
      <button type="button" class="quick-fab" aria-label="اختصارات" title="اختصارات" aria-haspopup="dialog" aria-expanded={drawer ? 'true' : 'false'} onClick={() => setDrawer(true)}>
        <Icon d={BOLT} />
        <span class="quick-fab-text" aria-hidden="true">
          اختصارات
        </span>
      </button>
      <Drawer open={drawer} title="اختصارات سريعة" onClose={() => setDrawer(false)}>
        <ul class="quick-list" role="list">
          {ids.map((id) => (
            <li key={id}>
              <a class="quick-btn quick-link" href={QUICK_ACTIONS[id].href} onClick={() => setDrawer(false)}>
                <span class="quick-emoji" aria-hidden="true">
                  {QUICK_ACTIONS[id].emoji}
                </span>
                <span class="quick-text">{QUICK_ACTIONS[id].label}</span>
              </a>
            </li>
          ))}
        </ul>
        <button
          type="button"
          class="quick-btn quick-customize quick-customize-wide"
          aria-haspopup="dialog"
          onClick={() => {
            setDrawer(false);
            setCustomizing(true);
          }}
        >
          <Icon d={SLIDERS} />
          <span class="quick-text">تخصيص</span>
        </button>
        {!wide && <Favorites onGo={() => setDrawer(false)} />}
      </Drawer>
      {customizing && View !== null && <View onClose={() => setCustomizing(false)} />}
    </>
  );
}
