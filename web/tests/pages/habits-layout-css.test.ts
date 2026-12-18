import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// V3-08 (§3.6): the board is two columns of the full width on a wide page (`1.45fr minmax(340px, 1fr)`), one on a
// phone; the habit page shows one of its three parts on a phone. happy-dom does not lay out, so the rules are read
// from the stylesheet itself.

const root = resolve(import.meta.dirname, '..', '..');
const css = readFileSync(join(root, 'src', 'pages', 'habits', 'habits.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('the board in two columns', () => {
  // A container query styles the container's descendants, never the container itself: the grid is a child of the frame
  // that is measured (the screenshot at 1440 showed one column when the board measured itself).
  it('is sized by a frame around it, not by itself', () => {
    expect(/\.habits-board-frame\s*\{[^}]*container-type:\s*inline-size/.test(css)).toBe(true);
    expect(/\.habits-board\s*\{[^}]*container-type/.test(css)).toBe(false);
    const page = readFileSync(join(root, 'src', 'pages', 'habits', 'index.tsx'), 'utf8');
    expect(page).toMatch(/<div class="habits-board-frame">\s*<div class="habits-board has-side">/);
  });

  it('two columns, 1.45fr and at least 340px, once the board has room (so at 1440)', () => {
    const wide = /@container\s*\(min-width:\s*(\d+)px\)\s*\{\s*\.habits-board\.has-side\s*\{([^}]*)\}/.exec(css);
    expect(wide).not.toBeNull();
    expect(Number(wide?.[1])).toBeLessThanOrEqual(1440 - 280);
    expect(wide?.[2]).toMatch(/grid-template-columns:\s*minmax\(0,\s*1\.45fr\)\s+minmax\(340px,\s*1fr\)/);
  });
});

describe('the three parts of the habit page', () => {
  it('the switch is hidden where the two columns show', () => {
    expect(/@media\s*\(width\s*>=\s*900px\)\s*\{\s*\.detail-parts\s*\{\s*display:\s*none/.test(css)).toBe(true);
  });

  it('under 900px only the chosen part shows', () => {
    const narrow = /@media\s*\(width\s*<\s*900px\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    for (const part of ['overview', 'log', 'plan']) {
      expect(narrow).toContain(`.detail-page[data-show='${part}'] [data-part]:not([data-part='${part}'])`);
    }
  });
});
