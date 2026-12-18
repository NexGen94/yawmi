// V3-09: the touch measure of the new controls. A style's name in the grid of styles («تركيز» is one short word) and a
// group in the settings index («أنا») were 25 to 37px wide in CI (e2e targets of 44). Each is at least 44 by 44.
// Read from the stylesheets, as happy-dom does no layout.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string =>
  readFileSync(resolve(import.meta.dirname, `../../src/${path}`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (css: string, selector: string): string => {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.[\]()]/g, '\\$&')}\\s*\\{`));
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};

describe('V3-09: the new controls are at least 44 by 44', () => {
  it('a style\'s name in the grid of styles', () => {
    const css = rule(read('pages/breath/breath.css'), '.style-card-radio');
    expect(css).toMatch(/min-block-size:\s*var\(--hit\);/);
    expect(css).toMatch(/min-inline-size:\s*var\(--hit\);/);
  });

  it('a group in the settings index', () => {
    const css = rule(read('pages/settings/settings.css'), '.settings-nav-item');
    expect(css).toMatch(/min-block-size:\s*var\(--hit\);/);
    expect(css).toMatch(/min-inline-size:\s*var\(--hit\);/);
  });
});
