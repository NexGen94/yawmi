import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// WCAG 1.4.11: a mark that carries meaning (a symbol in a key, the border of a field) needs 3 to 1
// against what it sits on. The tokens are the palette of design 5.1; --c-blue-light and
// --c-blue-pale are for decorative tracks only. Task 11 N-1: the «قادم» cell was drawn in
// --c-blue-pale, 1.2 to 1.
// WCAG 1.4.3: text needs 4.5 to 1. Every check runs in both token blocks, the light :root and the dark
// (prefers-color-scheme) one (R-handover M-4: dark --c-signal-ink was 4.16 to 1 on the hero).

const styles = join(resolve(import.meta.dirname, '..'), 'src', 'styles');
const tokens = readFileSync(join(styles, 'tokens.css'), 'utf8');
const components = readFileSync(join(styles, 'components.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const darkAt = tokens.indexOf('@media (prefers-color-scheme: dark)');
const blocks = { light: tokens.slice(0, darkAt), dark: tokens.slice(darkAt) } as const;
type Scheme = keyof typeof blocks;
const SCHEMES: Scheme[] = ['light', 'dark'];

/** The hex a token has in a scheme: its own line in that block, else (dark) the light one. */
function token(name: string, scheme: Scheme = 'light'): string {
  const find = (text: string): string | undefined => {
    const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith(`${name}:`));
    return line?.slice(name.length + 1).trim().replace(';', '');
  };
  const hex = find(blocks[scheme]) ?? find(blocks.light);
  if (!hex || !hex.startsWith('#')) throw new Error(`no token ${name}`);
  return hex;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The token a rule gives a property: `.heat-future { stroke: var(--c-blue) }` gives `--c-blue`. */
function ruleToken(selector: string, property: string): string {
  // Plain rules only: the text between the `}` before the selector and its own `}`.
  const rules = components.split('}').map((b) => b.split('{'));
  const block = rules.find(([head]) => (head ?? '').split(',').some((part) => part.trim() === selector));
  const body = block?.[1] ?? '';
  const value = body.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${property}:`));
  const match = value ? /var\((--[a-z0-9-]+)\)/.exec(value) : null;
  if (!match) throw new Error(`${selector} has no ${property}: var(--token)`);
  return match[1] as string;
}

describe('the contrast helper', () => {
  it('knows the extremes and the figures the design states', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrast(token('--c-blue'), token('--c-surface'))).toBeGreaterThan(4.5);
    expect(contrast(token('--c-blue-pale'), token('--c-surface'))).toBeLessThan(1.5);
  });

  it('reads the dark block, and falls back to the light one for a token the dark block leaves alone', () => {
    // Updated for #71: the card of the beach palette.
    expect(token('--c-surface', 'dark')).toBe('#1C2536');
    expect(token('--c-surface', 'light')).toBe('#FFFFFF');
  });
});

// #71, the beach palette: every pair of a text token and the ground it is drawn on, in both schemes.
// Text needs 4.5 to 1; a mark that carries meaning (a bar, a check, a ring, an icon, a border that
// means something) needs 3 to 1.
describe.each(SCHEMES)('%s: every text pair of the beach palette', (scheme) => {
  const ratio = (a: string, b: string): number => contrast(token(a, scheme), token(b, scheme));
  it.each([
    // ink on its grounds (the plain grounds are checked above as well)
    ['--c-ink', '--c-surface-3'],
    ['--c-ink', '--c-blue-pale'],
    ['--c-ink', '--c-sand-soft'],
    ['--c-ink-2', '--c-blue-pale'],
    // the primary action, the selected segment and their hover
    ['--c-on-accent', '--c-blue'],
    ['--c-on-accent', '--c-seg-on'],
    ['--c-on-accent', '--c-blue-hover'],
    ['--c-blue', '--c-bg'],
    ['--c-blue', '--c-surface'],
    // the one thing to do now: dark text on the warm fill, warm text on the page and the card
    ['--c-on-warm', '--c-warm'],
    ['--c-warm-ink', '--c-bg'],
    ['--c-warm-ink', '--c-surface'],
    ['--c-warm-ink', '--c-hero-bg'],
    // the semantic tints
    ['--c-sand', '--c-sand-soft'],
    ['--c-sand', '--c-surface'],
    ['--c-amber', '--c-amber-soft'],
    ['--c-signal-ink', '--c-surface-3'],
    // the deep-sea navigation: ink and muted labels, the current item, the current child
    ['--c-side-ink', '--c-sidebar-bg'],
    ['--c-side-ink', '--c-sidebar-hover'],
    ['--c-side-ink', '--c-side-sub'],
    ['--c-side-muted', '--c-sidebar-bg'],
    ['--c-side-muted', '--c-sidebar-hover'],
    ['--c-side-pill-ink', '--c-side-pill'],
  ])('%s on %s is 4.5 to 1', (ink, ground) => {
    expect(ratio(ink, ground)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['--c-calm', '--c-surface'],
    ['--c-calm', '--c-bg'],
    ['--c-calm', '--c-surface-2'],
    ['--c-line', '--c-surface'],
    ['--c-line', '--c-surface-2'],
    ['--c-signal', '--c-surface'],
    ['--c-signal', '--c-bg'],
    ['--c-scale-3', '--c-surface'],
    ['--c-side-focus', '--c-sidebar-bg'],
    ['--c-side-focus', '--c-sidebar-hover'],
    ['--c-side-pill', '--c-sidebar-bg'],
  ])('mark %s on %s is 3 to 1', (mark, ground) => {
    expect(ratio(mark, ground)).toBeGreaterThanOrEqual(3);
  });
});

describe.each(SCHEMES)('%s: marks that carry meaning have 3 to 1 against the card', (scheme) => {
  const surface = token('--c-surface', scheme);
  it.each([
    ['.heat-future', 'stroke'],
    ['.heat-none', 'stroke'],
    ['.heat-done', 'fill'],
    ['.heat-off', 'fill'],
    ['.heat-skipped', 'stroke'],
    ['.heat-hatch', 'stroke'],
    ['.heat-today', 'stroke'],
  ])('%s %s', (selector, property) => {
    const name = ruleToken(selector, property);
    expect(contrast(token(name, scheme), surface), `${selector} uses ${name}`).toBeGreaterThanOrEqual(3);
  });

  it('and on the tinted hero, where the same rules apply', () => {
    for (const selector of ['.heat-future', '.heat-done', '.heat-today']) {
      const name = ruleToken(selector, selector === '.heat-done' ? 'fill' : 'stroke');
      expect(contrast(token(name, scheme), token('--c-hero-bg', scheme)), selector).toBeGreaterThanOrEqual(3);
    }
  });
});

// The surfaces text sits on: the page, the card, the quiet button and the track, the tray, the hero.
const GROUNDS = ['--c-bg', '--c-surface', '--c-surface-2', '--c-tray', '--c-hero-bg'];

describe.each(SCHEMES)('%s: text has 4.5 to 1 on every surface it sits on', (scheme) => {
  it.each([['--c-ink'], ['--c-ink-2'], ['--c-signal-ink']])('%s', (ink) => {
    for (const ground of GROUNDS) {
      expect(contrast(token(ink, scheme), token(ground, scheme)), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the error text on its own tint (an error line), and the text on a teal fill', () => {
    expect(contrast(token('--c-signal-ink', scheme), token('--c-signal-bg', scheme))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token('--c-on-accent', scheme), token('--c-blue', scheme))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token('--c-on-accent', scheme), token('--c-blue-hover', scheme))).toBeGreaterThanOrEqual(4.5);
  });
});

// V3-01: palette D under the role names of the v3 prototype. The pairs that carry text or a control,
// in both schemes: the quietest ink on the card, the page and the quiet grounds (4.5 to 1), the text
// of the primary button (4.5 to 1), the border of a field and the focus ring (3 to 1, WCAG 1.4.11).
describe.each(SCHEMES)('%s: the v3 role pairs', (scheme) => {
  const ratio = (a: string, b: string): number => contrast(token(a, scheme), token(b, scheme));

  it.each([
    ['--ink-3', '--surface'],
    ['--ink-3', '--bg'],
    ['--ink-3', '--surface-2'],
    ['--ink-3', '--tray'],
    ['--on-primary', '--primary'],
    ['--on-primary', '--primary-hover'],
  ])('%s on %s is 4.5 to 1', (ink, ground) => {
    expect(ratio(ink, ground)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['--border-control', '--surface'],
    ['--ring', '--bg'],
    ['--ring', '--surface'],
  ])('mark %s on %s is 3 to 1', (mark, ground) => {
    expect(ratio(mark, ground)).toBeGreaterThanOrEqual(3);
  });
});

describe('no ink surface is left in the sheet', () => {
  it('has no .on-ink rule: no view uses it, and in dark mode it would put teal on near white (1.5 to 1)', () => {
    expect(components).not.toMatch(/\.on-ink\b/);
  });
});
