import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// R-handover M-20: green end-to-end runs hid the dark palette, because the suite only ever ran light.
// The config keeps a dark project (Chromium, colorScheme dark) on the sweep of every page and the
// accessibility spec, and the specs that prove the helpers can fail.

const web = resolve(import.meta.dirname, '..', '..');
const config = readFileSync(join(web, 'playwright.config.ts'), 'utf8');

describe('the projects of the end-to-end suite', () => {
  it('has a dark project that runs the pages and the accessibility specs', () => {
    expect(config).toMatch(/name: 'mobile-dark'[\s\S]*?testMatch: PAGES_AND_A11Y[\s\S]*?colorScheme: 'dark'/);
    expect(config).toMatch(/PAGES_AND_A11Y = \/\(\?:pages\|a11y\)/);
  });

  it('adds WebKit only when its browser is already installed', () => {
    expect(config).toMatch(/if \(webkitInstalled\(\)\)/);
    expect(config).toContain('mobile-webkit');
  });

  it('reads the data of the «mobile» project in the extra ones', () => {
    expect(config.match(/metadata: \{ data: 'mobile' \}/g)).toHaveLength(2);
    expect(readFileSync(join(web, 'e2e', 'fixtures.ts'), 'utf8')).toContain('testInfo.project.metadata?.data');
  });

  it('has the specs that prove the checks can fail, and the accessibility spec', () => {
    for (const name of ['a11y.spec.ts', 'helpers.spec.ts']) {
      expect(readFileSync(join(web, 'e2e', name), 'utf8').length, name).toBeGreaterThan(500);
    }
  });
});
