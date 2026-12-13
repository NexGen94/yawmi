import { useFavorites } from '../data/favorites';
import { FAVORITE_ICONS, favoriteActive, favoriteHref, isActive, NAV_GROUPS, type NavLink } from './nav';

export function Icon({ d, class: cls = 'nav-icon' }: { d: string; class?: string }) {
  return (
    <svg class={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

/** The letters of a `G …` shortcut beside an item: a hint for the eye (Latin keys, left to right). */
export function KeyHint({ keys }: { keys: readonly string[] }) {
  return (
    <kbd class="nav-kbd" dir="ltr" aria-hidden="true">
      {keys.join(' ')}
    </kbd>
  );
}

/** One navigation item. On the rail the label is small, under the icon. */
export function NavItem({ link, path, rail = false }: { link: NavLink; path: string; rail?: boolean }) {
  return (
    <a class="nav-link" href={link.href} aria-current={isActive(link.href, path) ? 'page' : undefined}>
      <Icon d={link.icon} />
      <span class="nav-label">{link.label}</span>
      {!rail && link.kbd && <KeyHint keys={link.kbd} />}
    </a>
  );
}

/** The groups of the navigation. The side panel gives each a visible heading; the rail gives it a
 *  hairline above (CSS) and keeps the heading as the list's name for screen readers. */
export function NavGroups({ path, rail = false }: { path: string; rail?: boolean }) {
  return (
    <>
      {NAV_GROUPS.map((group) => {
        const headingId = `nav-group-${group.id}`;
        return (
          <div class="nav-section" key={group.id}>
            {!rail && (
              <p class="nav-group-label" id={headingId}>
                {group.label}
              </p>
            )}
            <ul class="nav-list" role="list" aria-labelledby={rail ? undefined : headingId} aria-label={rail ? group.label : undefined}>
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

/** «المفضلة» under the groups: the goals, habits and tasks starred, newest first. Nothing at all when there are
 *  none. On the rail each is an icon with its title as the tip and the name. */
export function NavFavorites({ path, rail = false }: { path: string; rail?: boolean }) {
  const list = useFavorites();
  if (list.length === 0) return null;
  const headingId = 'nav-group-favorites';
  return (
    <div class="nav-section nav-favorites">
      {!rail && (
        <p class="nav-group-label" id={headingId}>
          المفضلة
        </p>
      )}
      <ul class="nav-list" role="list" aria-labelledby={rail ? undefined : headingId} aria-label={rail ? 'المفضلة' : undefined}>
        {list.map((f) => (
          <li key={`${f.kind}:${f.ref}`}>
            <a
              class="nav-link"
              href={favoriteHref(f)}
              title={f.title}
              aria-label={rail ? f.title : undefined}
              aria-current={favoriteActive(f, path) ? 'page' : undefined}
            >
              <Icon d={FAVORITE_ICONS[f.kind]} />
              {!rail && <span class="nav-label">{f.title}</span>}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
