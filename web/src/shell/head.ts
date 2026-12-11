// The head of the page that belongs to the route (W15, S8). `index.html` starts every page as
// noindex; a public page (the sign-in, and the two documents once reviewed) turns that to index and adds a canonical
// link and the Open Graph basics, and a private page removes them again. The title is the page's own
// (`syncPageTitle` writes it first), so a title carries the Arabic name of the route.

import { LOGIN_PATH } from '../auth/paths';

/** The routes search engines and link previews may read. Everything else is private. The privacy
 *  policy and the terms join this list only when the owner records their legal review (D-133). */
export const PUBLIC_HEAD_PATHS: readonly string[] = [LOGIN_PATH];

const DESCRIPTION = 'يومي: العادات واليوم والأهداف في مكان واحد.';
const SITE_NAME = 'يومي';
const OWNED = 'data-route-head';

function setMeta(attribute: 'name' | 'property', key: string, content: string): void {
  let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
  if (element === null) {
    element = document.createElement('meta');
    element.setAttribute(attribute, key);
    document.head.append(element);
  }
  element.setAttribute('content', content);
}

function clearRouteTags(): void {
  for (const element of document.head.querySelectorAll(`[${OWNED}]`)) element.remove();
}

function addOwned(element: Element): void {
  element.setAttribute(OWNED, '');
  document.head.append(element);
}

/** Make the head match `path` (a pathname, with or without a query or hash). */
export function syncHead(path: string): void {
  const pathname = path.split(/[?#]/)[0] ?? path;
  clearRouteTags();
  const isPublic = PUBLIC_HEAD_PATHS.includes(pathname);
  setMeta('name', 'robots', isPublic ? 'index, follow' : 'noindex, nofollow');
  if (!isPublic) return;
  const url = `${location.origin}${pathname}`;
  const link = document.createElement('link');
  link.setAttribute('rel', 'canonical');
  link.setAttribute('href', url);
  addOwned(link);
  const tags: [string, string][] = [
    ['og:title', document.title],
    ['og:description', DESCRIPTION],
    ['og:type', 'website'],
    ['og:locale', 'ar_AR'],
    ['og:site_name', SITE_NAME],
    ['og:url', url],
  ];
  for (const [key, content] of tags) {
    const tag = document.createElement('meta');
    tag.setAttribute('property', key);
    tag.setAttribute('content', content);
    addOwned(tag);
  }
}
