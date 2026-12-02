import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../../src/pages/habits/habits.css'), 'utf8');

/** The body of the first `@media (<query>) { ... }` block, with its braces balanced. */
function block(query: string): string {
  const start = css.indexOf(`@media (${query})`);
  if (start < 0) return '';
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  return '';
}

// Source-text checks of the stylesheet. The layout itself was measured once in a headless browser (see the
// report); the e2e specs keep the 44 px targets and the no-sideways-scroll rule at 390, 768 and 1440.
describe('the board stylesheet (W10 review)', () => {
  it('on a wide window the habits of a group are tiles in a grid, as in the mock; the phone layout is untouched', () => {
    const wide = block('width >= 1024px');
    expect(wide).toMatch(/\.habits-card \.habit-list\s*\{[^}]*display:\s*grid/);
    expect(wide).toMatch(/grid-template-columns:\s*repeat\(auto-fill,\s*minmax\(min\(100%,\s*26rem\),\s*1fr\)\)/);
    expect(wide).toMatch(/\.habits-card \.habit-row\s*\{[^}]*max-inline-size:\s*none/);
    // a tile is narrower than 560 px, so its row is stacked (title, badge, actions), never side by side
    expect(wide).toMatch(/\.habits-card \.habit-row\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(wide).toMatch(/\.habits-card \.habit-row \.check-badge\s*\{[^}]*flex-basis:\s*100%/);
    // the long «تبدأ في …» pill wraps inside the tile
    expect(wide).toMatch(/\.habits-card \.habit-row \.badge\s*\{[^}]*white-space:\s*normal/);
    // nothing outside the media query turns the list into a grid
    expect(css.replace(wide, '')).not.toMatch(/\.habits-card \.habit-list\s*\{[^}]*display:\s*grid/);
  });

  it('on a phone the four status chips take less padding and the note size, so they stay on one row', () => {
    const phone = block('width < 420px');
    expect(phone).toMatch(/\.habits-controls \.segment\s*\{[^}]*padding-inline:\s*var\(--sp-2\)/);
    expect(phone).toMatch(/\.habits-controls \.segment\s*\{[^}]*font-size:\s*var\(--fs-note\)/);
    // the touch size is never given up: no height or minimum width is set here
    expect(phone).not.toMatch(/\.habits-controls \.segment\s*\{[^}]*(min-block-size|block-size|min-inline-size)/);
  });
});
