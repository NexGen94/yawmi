import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// V2-P9 review (WCAG 2.5.8, the 44px rule of the app): the habit link of a row of «إنجازاتي» was a line
// of text. The whole title line is the link, a block at least 44px tall.

const root = resolve(import.meta.dirname, '..', '..');
const css = readFileSync(join(root, 'src', 'pages', 'habits', 'achievements', 'achievements.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);
const page = readFileSync(join(root, 'src', 'pages', 'habits', 'achievements.tsx'), 'utf8');

function bodyOf(selector: string): string {
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, head]) =>
    (head ?? '').split(',').some((part) => part.trim() === selector),
  );
  return rule?.[2] ?? '';
}

describe('the habit link of a row of «إنجازاتي» is a 44px target', () => {
  it('is a block of the whole title line', () => {
    const body = bodyOf('.ach-row-link');
    expect(body).toMatch(/display:\s*(flex|block)/);
    expect(body).toMatch(/min-block-size:\s*var\(--hit\)/);
    expect(page).toMatch(/<a class="ach-row-link ach-row-title"/);
  });

  it('looks like a link: a chevron at its end', () => {
    const body = bodyOf('.ach-row-link::after');
    expect(body).toMatch(/content:\s*'‹'/);
    expect(body).toMatch(/margin-inline-start:\s*auto/);
  });
});
