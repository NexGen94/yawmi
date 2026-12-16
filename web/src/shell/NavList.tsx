import { useRef, useState } from 'preact/hooks';

import { FULL_NOTE } from '../ui/FavoriteToggle';
import { SIDEBAR_FAVORITES, toggleFavorite, useFavorites, favoritesFull, MAX_FAVORITES } from '../data/favorites';
import { fmt } from '../lib/format';
import { Drawer } from '../ui/Drawer';
import { Icon } from '../ui/Icon';
import { star } from '../ui/icons';
import { FAVORITE_ICONS, favoriteActive, favoriteHref, isActive, NAV_GROUPS, type NavLink } from './nav';

/** One navigation item. On the rail the label is hidden (it stays the item's name and its tip). */
export function NavItem({ link, path, rail = false }: { link: NavLink; path: string; rail?: boolean }) {
  return (
    <a class="nav-item" href={link.href} title={rail ? link.label : undefined} aria-current={isActive(link.href, path) ? 'page' : undefined}>
      <Icon icon={link.icon} />
      <span class="nav-label">{link.label}</span>
    </a>
  );
}

/** The groups of the navigation. The side panel gives each a visible heading (the last one has none, only a
 *  hairline above); the rail keeps the headings as the lists' names for screen readers. */
export function NavGroups({ path, rail = false }: { path: string; rail?: boolean }) {
  return (
    <>
      {NAV_GROUPS.map((group) => {
        const headingId = `nav-group-${group.id}`;
        const shown = !rail && group.quiet !== true;
        return (
          <div class="nav-section" data-group={group.id} key={group.id}>
            {shown && (
              <p class="nav-group-label" id={headingId}>
                {group.label}
              </p>
            )}
            <ul class="nav-list" role="list" aria-labelledby={shown ? headingId : undefined} aria-label={shown ? undefined : group.label}>
              {group.items.map((link) => (
                <li key={link.href}>
                  <NavItem link={link} path={path} rail={rail} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}

/** «المفضلة» under the groups (D-171 #8): the goals, habits and tasks starred, newest first. The panel lists the
 *  first ten; past ten a «عرض الكل (n)» button opens all of them (up to fifty) in a sheet. Nothing at all when
 *  there are none. The rail shows only the star with the count; the sheet is the way to the list there. */
export function NavFavorites({ path, rail = false }: { path: string; rail?: boolean }) {
  const list = useFavorites();
  const [all, setAll] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  if (list.length === 0) return null;
  const headingId = 'nav-group-favorites';
  const shown = list.slice(0, SIDEBAR_FAVORITES);
  return (
    <div class="nav-section nav-favorites sb-fav">
      {!rail && (
        <div class="fav-head">
          <p class="nav-group-label" id={headingId}>
            <Icon icon={star} size={16} />
            <span>المفضلة</span>
          </p>
          {list.length > SIDEBAR_FAVORITES && (
            <button
              type="button"
              class="fav-all"
              ref={opener}
              aria-haspopup="dialog"
              onClick={(event) => {
                (event.currentTarget as HTMLElement).focus();
                setAll(true);
              }}
            >
              {`عرض الكل (${fmt.num(list.length)})`}
            </button>
          )}
        </div>
      )}
      {!rail && (
        <ul class="nav-list fav-list" role="list" aria-labelledby={headingId}>
          {shown.map((f) => (
            <li key={`${f.kind}:${f.ref}`}>
              <a class="nav-item fav-item" href={favoriteHref(f)} title={f.title} aria-current={favoriteActive(f, path) ? 'page' : undefined}>
                <Icon icon={FAVORITE_ICONS[f.kind]} size={16} />
                <span class="nav-label">{f.title}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {rail && (
        <ul class="nav-list" role="list" aria-label="المفضلة">
          <li>
            <button type="button" class="nav-item fav-rail" title="المفضلة" aria-label={`المفضلة (${fmt.num(list.length)})`} onClick={() => setAll(true)}>
              <Icon icon={star} />
              <span class="nav-label">المفضلة</span>
            </button>
          </li>
        </ul>
      )}
      <FavoritesSheet open={all} onClose={() => setAll(false)} />
    </div>
  );
}

const KIND_WORD = { task: 'مهمة', goal: 'هدف', habit: 'عادة' } as const;

/** The sheet of every favorite (up to fifty): each row leads to its page and has the star to take it off. */
export function FavoritesSheet({ open, onClose }: { open: boolean; onClose(): void }) {
  const list = useFavorites();
  return (
    <Drawer open={open} title={`المفضلة (${fmt.num(list.length)})`} onClose={onClose}>
      <p class="fav-note">{`تُحفظ حتى ${fmt.num(MAX_FAVORITES)}، وتعرض اللوحة الجانبية أول ${fmt.num(SIDEBAR_FAVORITES)}.`}</p>
      {favoritesFull() && <p class="fav-note" role="status">{FULL_NOTE()}</p>}
      <ul class="fav-sheet" role="list">
        {list.map((f) => (
          <li key={`${f.kind}:${f.ref}`} class="fav-row">
            <button
              type="button"
              class="fav-star"
              aria-label={`إزالة «${f.title}» من المفضلة`}
              onClick={() => void toggleFavorite(f)}
            >
              <Icon icon={star} size={16} />
            </button>
            <a class="fav-link" href={favoriteHref(f)} onClick={onClose}>
              {f.title}
            </a>
            <span class="fav-kind">{KIND_WORD[f.kind]}</span>
          </li>
        ))}
      </ul>
    </Drawer>
  );
}
