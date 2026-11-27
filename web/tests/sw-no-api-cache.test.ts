// The service worker never keeps an answer of the API (security review of PR 75, S9): /v1 replies
// are one person's data, and a cache would serve them to the next person on the browser. The worker
// precaches the shell only; this fails as soon as runtime caching is added anywhere.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const webRoot = resolve(import.meta.dirname, '..');
const sw = readFileSync(join(webRoot, 'src', 'sw.ts'), 'utf8');
const pwa = readFileSync(join(webRoot, 'pwa.config.ts'), 'utf8');

describe('the service worker and the API', () => {
  it('imports no caching strategy and no runtime cache', () => {
    expect(sw).not.toMatch(/workbox-strategies|workbox-expiration|workbox-cacheable-response/);
    expect(sw).not.toMatch(/\b(NetworkFirst|CacheFirst|StaleWhileRevalidate|NetworkOnly|CacheOnly)\b/);
    expect(sw).not.toMatch(/caches\.(open|match)|cache\.put/);
    expect(pwa).not.toMatch(/runtimeCaching/);
  });

  it('registers exactly one route: the navigation fallback, which excludes /v1', () => {
    const routes = [...sw.matchAll(/registerRoute\(/g)];
    expect(routes).toHaveLength(1);
    expect(sw).toMatch(/registerRoute\(new NavigationRoute\(createHandlerBoundToURL\('index\.html'\), \{ denylist: \[\/\^\\\/v1\\\/\/\] \}\)\)/);
  });

  it('answers no fetch itself', () => {
    expect(sw).not.toMatch(/addEventListener\(\s*['"]fetch['"]/);
    expect(sw).not.toMatch(/setDefaultHandler|setCatchHandler/);
  });
});
