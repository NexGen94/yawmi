import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// V3-01 (D-171 #12): colours reach a screen only through the tokens, and icons are the monochrome line
// icons of src/ui/Icon.tsx, never a colour emoji. Under src/ (.ts, .tsx, .css) nothing but
// src/styles/tokens.css writes a colour value (hex, rgb(), hsl(), oklch() and the other functions), and
// nothing writes an emoji (a pictograph, a dingbat, a variation-selector emoji).
// Four files still carry emoji and are cleaned by later tasks of the v3 plan. They are listed below, and
// the list may only shrink: a listed file with no emoji left fails, so whoever cleans it removes it.

const webRoot = resolve(import.meta.dirname, '..');
const src = join(webRoot, 'src');
const TOKENS = 'src/styles/tokens.css';
const rel = (path: string): string => relative(webRoot, path).replaceAll('\\', '/');

export const EMOJI_ALLOWLIST = [
  'src/shell/quick-actions.ts',
  'src/pages/mission/index.tsx',
  'src/pages/calendar/calendar.css',
  'src/pages/settings/sections/nudges.tsx',
] as const;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const files = walk(src).filter((file) => /\.(ts|tsx|css)$/.test(file));

// #rgb, #rgba, #rrggbb, #rrggbbaa that are not part of a longer word or an HTML entity (the rule of styles.test.ts).
const HEX = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/gi;

/** Every raw colour a source text writes (comments included: a hex in a comment is still a second copy of the palette). */
export function rawColours(text: string): string[] {
  return [...text.matchAll(HEX), ...text.matchAll(COLOUR_FUNCTION)].map((m) => m[0]);
}

// A colour emoji or a pictograph used as an icon: Unicode's Extended_Pictographic and Emoji_Presentation
// (the speech balloons, the bell, the calendar, the clocks, the arrows that are drawn as emoji), the whole
// Miscellaneous Symbols and Dingbats blocks (the check marks, the cross), the variation selector that asks for
// the emoji form, and the keycap. Plain text arrows (U+2190 to U+2193), the geometric bullets and the
// copyright, registered and trade mark signs are text, and are not matched.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u2600-\u27BF]|\uFE0F|\u20E3/gu;

/** Every emoji a source text writes (comments included: an emoji in a comment is the next one in a string). */
export function emojis(text: string): string[] {
  return [...text.replace(/[\u00A9\u00AE\u2122]/g, '').matchAll(EMOJI)].map((m) => m[0]);
}

describe('the detectors catch what they must', () => {
  it('flag a raw colour in any of its spellings', () => {
    for (const bad of [
      'a{color:#fff}',
      "const c = '#FFFFFF';",
      'a{background:#ffffffcc}',
      'a{color:#abcd}',
      'a{color:rgb(1,2,3)}',
      'a{color:RGBA(0 0 0 / .5)}',
      'a{color:hsl(10 20% 30%)}',
      'a{color:oklch(60% .1 250)}',
      'a{color:color-mix(in srgb, red, blue)}',
    ]) {
      expect(rawColours(bad), bad).not.toEqual([]);
    }
  });

  it('spare the tokens, the anchors and the entities', () => {
    for (const good of ['a{color:var(--ink)}', 'a{color:var(--c-ink)}', 'href="#main"', 'a &#128512; b', "id='#top'", 'a{fill:currentColor}']) {
      expect(rawColours(good), good).toEqual([]);
    }
  });

  it('flag a colour emoji, a pictograph, a dingbat and an emoji arrow', () => {
    for (const bad of ['🔔', '✅ تم', '📅', '⏱️', '1️⃣', '↔️', '✔', '✚', '🌙', '👍🏽', '⚠️']) {
      expect(emojis(bad), bad).not.toEqual([]);
    }
  });

  it('spare text: Arabic, digits, plain arrows, bullets and the legal signs', () => {
    for (const good of ['يومي · اليوم', '1 2 3', '← →', '●', '○', '▲', '«نص»', '…', '© 2026', '®', '™', '#']) {
      expect(emojis(good), good).toEqual([]);
    }
  });
});

describe('src/ writes no raw colour outside tokens.css', () => {
  it('walks the stylesheets and the sources of the app', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.map(rel)).toContain(TOKENS);
  });

  it('tokens.css is the one file that holds colour values', () => {
    expect(rawColours(readFileSync(join(webRoot, TOKENS), 'utf8')).length).toBeGreaterThan(100);
  });

  it('no other .ts, .tsx or .css file does', () => {
    const offenders = files
      .filter((file) => rel(file) !== TOKENS)
      .flatMap((file) => rawColours(readFileSync(file, 'utf8')).map((hit) => `${rel(file)}: ${hit}`));
    expect(offenders).toEqual([]);
  });
});

describe('src/ writes no emoji, but the four files a later task cleans', () => {
  it('lists exactly those four, and they exist', () => {
    expect([...EMOJI_ALLOWLIST].sort()).toEqual(
      [
        'src/pages/calendar/calendar.css',
        'src/pages/mission/index.tsx',
        'src/pages/settings/sections/nudges.tsx',
        'src/shell/quick-actions.ts',
      ].sort(),
    );
    for (const name of EMOJI_ALLOWLIST) expect(existsSync(join(webRoot, name)), name).toBe(true);
  });

  it('no file outside the list does', () => {
    const allowed = new Set<string>(EMOJI_ALLOWLIST);
    const offenders = files
      .filter((file) => !allowed.has(rel(file)))
      .flatMap((file) => emojis(readFileSync(file, 'utf8')).map((hit) => `${rel(file)}: ${hit} U+${(hit.codePointAt(0) ?? 0).toString(16)}`));
    expect(offenders).toEqual([]);
  });

  it.each(EMOJI_ALLOWLIST)('%s still holds an emoji (when it does not, take it off the list)', (name) => {
    expect(emojis(readFileSync(join(webRoot, name), 'utf8')).length, `${name} is clean: remove it from EMOJI_ALLOWLIST`).toBeGreaterThan(0);
  });
});
