import { Icon } from '../ui/Icon';
import { crumbsOf } from './nav';

/** «يومي › the section › the page» in the top bar (D-172). The first two are links, the page itself is the
 *  current one. Nothing for a path that is no page (the not-found page names itself). */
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
              {crumb.href !== undefined && !last ? <a href={crumb.href}>{crumb.label}</a> : <span aria-current={last ? 'page' : undefined}>{crumb.label}</span>}
              {!last && <Icon name="fwd" size={16} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
