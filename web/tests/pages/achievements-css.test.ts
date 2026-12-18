import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// V3-08: «إنجازاتي» is two columns of the full width on a wide window (1440: two columns), one column on a phone.
// happy-dom does not lay out, so the rule is read from the stylesheet itself.

const root = resolve(import.meta.dirname, '..', '..');
const css = readFileSync(join(root, 'src', 'pages', 'habits', 'achievements', 'achievements.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('the two columns of «إنجازاتي»', () => {
  it('one column by default', () => {
    const base = /\.ach-cols\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(base).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });

  it('two equal columns once the page is 760px wide or more (so at 1440), sized by the page container', () => {
    const wide = /@container\s*\(min-width:\s*(\d+)px\)\s*\{\s*\.ach-cols\s*\{([^}]*)\}/.exec(css);
    expect(wide).not.toBeNull();
    expect(Number(wide?.[1])).toBeLessThanOrEqual(1440 - 280); // room for the side navigation at 1440
    expect(wide?.[2]).toMatch(/grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(/\.ach-page\s*\{[^}]*container-type:\s*inline-size/.test(css)).toBe(true);
  });

  it('no fixed page width: it fills from 390 to 1920', () => {
    expect(css).not.toMatch(/max-inline-size:\s*\d{3,}px/);
    expect(css).not.toMatch(/(?<![-\w])width:\s*\d{3,}px/);
  });
});
