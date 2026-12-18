import { useState } from 'preact/hooks';

import { Icon } from '../ui/Icon';
import { search, settings, star } from '../ui/icons';
import { AskButton } from './AskButton';
import { Breadcrumbs } from './Breadcrumbs';
import { ConnectionStatus, OfflineNote, SaveStatus } from './ConnectionStatus';
import { crumbsOf, FOOT } from './nav';
import { FavoritesSheet } from './NavList';
import { NewMenu } from './NewMenu';
import { SearchSheet, TopSearch } from './Search';
import { BrandMark } from './Sidebar';

// The header above every page (D-172). 640px and up: the breadcrumbs at the start, the search in the middle,
// then the save state, «جديد» and «سؤال» (not on /ask, where the page is the question). Under 640px: the mark with the name
// of the page open (as in the prototype) and ONE capsule (search, «سؤال», the connection dot, the settings). The theme control is in Settings.
// Each page writes its own <h1> below it. No key opens any of it (D-171).
export function TopBar(props: { narrow: boolean; ask: boolean; path: string }) {
  const [searching, setSearching] = useState(false);
  const [favorites, setFavorites] = useState(false);
  if (props.narrow) {
    return (
      <header class="topbar topbar-phone">
        <div class="topbar-brand">
          <BrandMark />
          <span class="topbar-title">{crumbsOf(props.path).at(-1)?.label ?? 'يومي'}</span>
        </div>
        <div class="phone-capsule">
          <button type="button" class="icon-btn" aria-label="فتح البحث" aria-haspopup="dialog" onClick={() => setSearching(true)}>
            <Icon icon={search} />
          </button>
          <button type="button" class="icon-btn" aria-label="المفضلة" aria-haspopup="dialog" onClick={() => setFavorites(true)}>
            <Icon icon={star} />
          </button>
          {props.ask && <AskButton round />}
          <ConnectionStatus />
          <a class="icon-btn capsule-settings" href={FOOT.settings.href} aria-label={FOOT.settings.label}>
            <Icon icon={settings} />
          </a>
        </div>
        <OfflineNote lead />
        <SearchSheet open={searching} onClose={() => setSearching(false)} />
        <FavoritesSheet open={favorites} onClose={() => setFavorites(false)} />
      </header>
    );
  }
  return (
    <>
      <header class="topbar">
        <Breadcrumbs path={props.path} />
        <TopSearch />
        <div class="tb-end">
          <SaveStatus />
          <NewMenu />
          {props.ask && <AskButton />}
        </div>
      </header>
      {/* Offline is said in a sentence too, not by the word and the ring alone (the sidebar's own line is hidden on the rail) */}
      <OfflineNote strip />
    </>
  );
}
