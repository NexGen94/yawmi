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

  it('looks like a link: an SVG chevron at its end that points forward (left in a right-to-left page)', () => {
    // a glyph such as ‹ is mirrored by the bidi algorithm in a right-to-left line, so it pointed back
    expect(bodyOf('.ach-row-link::after')).toBe('');
    expect(page).toMatch(/<svg class="ach-chev"[^>]*aria-hidden="true"/);
    expect(page).toContain('d="M15 6l-6 6 6 6"');
    expect(bodyOf('.ach-chev')).toMatch(/margin-inline-start:\s*auto/);
    expect(bodyOf(':dir(ltr) .ach-chev')).toMatch(/transform:\s*scaleX\(-1\)/);
  });
});

describe('«كتابة السبب» on the celebration card is a 44px target (V3-08 review: it was 58×19)', () => {
  it('is an inline box at least 44px tall', () => {
    const card = readFileSync(join(root, 'src', 'pages', 'habits', 'achievements', 'CelebrationCard.tsx'), 'utf8');
    expect(card).toMatch(/<a class="link-inline ach-reason-link"/);
    const body = bodyOf('.ach-reason-link');
    expect(body).toMatch(/display:\s*inline-flex/);
    expect(body).toMatch(/align-items:\s*center/);
    expect(body).toMatch(/min-block-size:\s*var\(--hit\)/);
  });
});
