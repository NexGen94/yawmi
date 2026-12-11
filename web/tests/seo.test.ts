// @vitest-environment happy-dom
// W15, S8: the manifest and the head. The manifest says what the app is and carries both icon kinds;
// every private route is noindex and carries no canonical or social tags; the public pages carry a
// canonical link and the Open Graph basics; robots.txt stays closed until W21.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { manifest } from '../pwa.config';
import { PUBLIC_HEAD_PATHS, syncHead } from '../src/shell/head';

const read = (path: string): string => readFileSync(resolve(__dirname, '..', path), 'utf8');
const meta = (name: string): string | null => document.head.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? null;
const property = (name: string): string | null =>
  document.head.querySelector(`meta[property="${name}"]`)?.getAttribute('content') ?? null;
const canonical = (): string | null => document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;

afterEach(() => {
  document.head.replaceChildren();
});

describe('the manifest', () => {
  it('has a description and categories, in Arabic', () => {
    expect(manifest.description).toMatch(/[؀-ۿ]/);
    expect(manifest.description.length).toBeGreaterThan(20);
    expect(manifest.categories).toEqual(['productivity', 'lifestyle']);
    expect(manifest.lang).toBe('ar');
    expect(manifest.dir).toBe('rtl');
  });

  it('carries icons for "any" and a maskable one', () => {
    const purposes = manifest.icons.map((i) => (i as { purpose?: string }).purpose ?? 'any');
    expect(purposes.filter((p) => p === 'any').length).toBeGreaterThanOrEqual(2);
    expect(purposes).toContain('maskable');
    expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  });
});

describe('the head', () => {
  it.each(['/', '/settings', '/habits/new', '/day', '/goals/G-00000001', '/pair', '/account-deleted', '/login/callback', '/nowhere'])(
    'a private or unknown route (%s) is noindex and has no canonical or social tags',
    (path) => {
      syncHead(path);
      expect(meta('robots')).toBe('noindex, nofollow');
      expect(canonical()).toBeNull();
      expect(property('og:title')).toBeNull();
    },
  );

  it.each(['/login'])('the public page %s has a canonical link and the Open Graph basics', (path) => {
    document.title = 'عنوان الصفحة · يومي';
    syncHead(path);
    expect(PUBLIC_HEAD_PATHS).toContain(path);
    expect(meta('robots')).toBe('index, follow');
    expect(canonical()).toBe(`${location.origin}${path}`);
    expect(property('og:title')).toBe('عنوان الصفحة · يومي');
    expect(property('og:type')).toBe('website');
    expect(property('og:locale')).toBe('ar_AR');
    expect(property('og:site_name')).toBe('يومي');
    expect(property('og:url')).toBe(`${location.origin}${path}`);
    expect(property('og:description')).toMatch(/[؀-ۿ]/);
  });

  // The two documents are unreviewed drafts with blank placeholders (W15): they stay out of search
  // results and link previews until the owner records the legal review (W18 fix round 1).
  it.each(['/privacy', '/terms'])('the draft %s stays noindex, with no canonical or social tags, until the legal review', (path) => {
    syncHead(path);
    expect(PUBLIC_HEAD_PATHS).not.toContain(path);
    expect(meta('robots')).toBe('noindex, nofollow');
    expect(canonical()).toBeNull();
    expect(property('og:title')).toBeNull();
  });

  it('moving from a public page to a private one removes what the public page added', () => {
    syncHead('/login');
    syncHead('/settings');
    expect(canonical()).toBeNull();
    expect(property('og:title')).toBeNull();
    expect(meta('robots')).toBe('noindex, nofollow');
    expect(document.head.querySelectorAll('meta[name="robots"]')).toHaveLength(1);
  });

  it('the page ignores a query string and a hash when it names the canonical address', () => {
    syncHead('/login?next=%2Fsettings');
    expect(canonical()).toBe(`${location.origin}/login`);
  });
});

describe('the static files', () => {
  it('index.html is noindex until a page says otherwise, with an Arabic description', () => {
    const html = read('index.html');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).toMatch(/<meta name="description" content="[^"]*[؀-ۿ]/);
    expect(html).toContain('<html lang="ar" dir="rtl">');
  });

  it('robots.txt stays closed until W21 (the change is a note in the RUNBOOK, not a file switch)', () => {
    expect(read('public/robots.txt').trim().split(/\r?\n/)).toEqual(['User-agent: *', 'Disallow: /']);
    expect(readFileSync(resolve(__dirname, '../../deploy/RUNBOOK.md'), 'utf8')).toContain('web/public/robots.txt');
  });
});
