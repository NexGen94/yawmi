// V3-09, plan section 8: on a phone the index of the settings is a sticky row of tabs under the top bar, so a section
// brought into view (by the index or by `?section=`) must stop below both bars: its heading is never under the tabs.
// Read from the stylesheet, as happy-dom does no layout.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/settings/settings.css'), 'utf8');
const phone = css.slice(css.indexOf('@media (width < 900px)'));

describe('the settings index on a phone', () => {
  it('is a sticky row under the top bar', () => {
    expect(css).toMatch(/\.settings-nav\s*\{[^}]*position:\s*sticky;[^}]*inset-block-start:\s*calc\(var\(--top\)/);
    expect(phone).toMatch(/\.settings-nav\s*\{[^}]*flex-direction:\s*row/);
  });

  it('a group and every card with a link stop below the top bar and the row of tabs', () => {
    expect(phone).toMatch(/\.settings-group,\s*\.settings-group \[id\]\s*\{[^}]*scroll-margin-block-start:\s*calc\(var\(--top\) \+ var\(--hit\)/);
  });
});

describe('the settings index on a desktop', () => {
  // The index is the side column (V3-09); the old two columns of cards (column-count on the state frame) would split
  // the index and the cards into columns of their own and push the page wider than the window at 1280 (CI, e2e).
  it('the cards are one column beside the index: no column-count around them', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rules).not.toMatch(/column-count/);
    expect(rules).toMatch(/\.settings-layout\s*\{[^}]*grid-template-columns:\s*240px minmax\(0, 1fr\)/);
  });
});
