import { Icon } from '../ui/Icon';
import { fwd } from '../ui/icons';
import { crumbsOf } from './nav';

/** «يومي › the section › the page» in the top bar (D-172). The first two are links, the page itself is the
 *  current one. Nothing for a path that is no page (the not-found page names itself). A link of the path is named
 *  with its place («المهام (في المسار)»): the side panel has a link with the same word, and the two are not the same
 *  control to a person who hears the list of links. The visible word stays the first words of the name (WCAG 2.5.3). */
export function Breadcrumbs({ path }: { path: string }) {
  const crumbs = crumbsOf(path);
  if (crumbs.length === 0) return <div class="crumbs" />;
  return (
    <nav class="crumbs" aria-label="المسار">
      <ol>
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${index}:${crumb.label}`}>
              {crumb.href !== undefined && !last ? <a href={crumb.href} aria-label={`${crumb.label} (في المسار)`}>
                  {crumb.label}
                </a> : <span aria-current={last ? 'page' : undefined}>{crumb.label}</span>}
              {!last && <Icon icon={fwd} size={16} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
