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
