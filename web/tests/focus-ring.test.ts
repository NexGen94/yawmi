import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

// WCAG 2.4.7 (R-handover M-2). The ring was a box-shadow, and a component rule of equal or higher
// specificity that set its own box-shadow (the primary button, a checked segment, an invalid field, a
// pressed plan button, everything in a dialog) erased it, in dark mode down to `none`. Now there is one
// ring, an outline, drawn by one rule for every element. These checks keep it that way in every
// stylesheet of the app: no other rule may restyle or remove an outline, except the few named below.

const webRoot = resolve(import.meta.dirname, '..');
const src = join(webRoot, 'src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const sheets = walk(src)
  .filter((file) => file.endsWith('.css'))
  .map((file) => ({
    file: relative(webRoot, file).replaceAll('\\', '/'),
    css: readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
  }));

interface Rule {
  file: string;
  selector: string;
  body: string;
}

/** Innermost rules ({ } with no { } inside), so a rule inside @media is read as a rule. */
const rules: Rule[] = sheets.flatMap(({ file, css }) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, head, body]) => ({
    file,
    selector: (head ?? '').trim().replace(/\s+/g, ' '),
    body: body ?? '',
  })),
);

const RING = '3px solid var(--c-focus)';
const declarations = (body: string, property: RegExp): string[] =>
  body
    .split(';')
    .map((d) => d.trim())
    .filter((d) => property.test(d.split(':')[0]?.trim() ?? ''))
    .map((d) => d.slice(d.indexOf(':') + 1).trim());

// The rules that may set an outline that is not the ring: a heading or <main> that takes the focus by
// script (they are not controls), and the today mark of the breathing dots (a drawn mark, never focused).
const ALLOWED_OTHER_OUTLINE = new Set([
  '#main:focus, #main h1:focus',
  '.breath-stage .card-title:focus, .breath-stage .card-title:focus-visible',
  ".session-dot[data-today='true'] .session-dot-mark",
]);

describe('the focus ring', () => {
  it('is drawn by one rule for every focusable element: an outline of --c-focus, set off by a gap', () => {
    const ring = rules.filter((rule) => rule.selector === ':focus-visible');
    expect(ring.map((rule) => rule.file)).toEqual(['src/styles/components.css']);
    expect(declarations(ring[0]?.body ?? '', /^outline$/)).toEqual([RING]);
    expect(declarations(ring[0]?.body ?? '', /^outline-offset$/)).toEqual(['2px']);
  });

  it('no other rule restyles or removes an outline (offset only), and none uses !important', () => {
    const offenders = rules
      .filter((rule) => rule.selector !== ':focus-visible' && !ALLOWED_OTHER_OUTLINE.has(rule.selector))
      .filter((rule) => declarations(rule.body, /^outline(?:-(?:style|width|color))?$/).length > 0)
      .map((rule) => `${rule.file}: ${rule.selector}`);
    expect(offenders).toEqual([]);
    const important = rules.filter((rule) => /outline[^;]*!important/.test(rule.body)).map((rule) => rule.selector);
    expect(important).toEqual([]);
  });

  it('the old shadow ring is gone: no stylesheet reads --focus', () => {
    const readers = rules.filter((rule) => /var\(--focus\)/.test(rule.body)).map((rule) => `${rule.file}: ${rule.selector}`);
    expect(readers).toEqual([]);
  });

  it('links and the plain focus links are reached by the same rule: none of them is excluded', () => {
    const ring = rules.find((rule) => rule.selector === ':focus-visible');
    expect(ring?.selector).not.toMatch(/:not\(/);
  });

  it('a check that the rule is real: an erasing rule would be caught', () => {
    const fake: Rule = { file: 'x.css', selector: '.btn-primary:focus-visible', body: 'outline: none; box-shadow: none' };
    expect(declarations(fake.body, /^outline(?:-(?:style|width|color))?$/)).toEqual(['none']);
  });
});

describe('the ring has 3 to 1 against every surface it can sit on, in both schemes (WCAG 1.4.11)', () => {
  const tokens = readFileSync(join(src, 'styles', 'tokens.css'), 'utf8');
  const darkAt = tokens.indexOf('@media (prefers-color-scheme: dark)');
  const hex = (scheme: 'light' | 'dark', name: string): string => {
    const part = scheme === 'light' ? tokens.slice(0, darkAt) : tokens.slice(darkAt);
    const found = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})\\b`).exec(part)?.[1];
    if (!found) throw new Error(`no ${scheme} ${name}`);
    return found;
  };
  // The ring of the page (--c-focus) reaches 3 to 1 on every ground it can be drawn on, the deep-sea
  // sidebar included: the skip link is drawn over the sidebar and is not inside it (review of #72, M1).
  it.each(['light', 'dark'] as const)('%s', (scheme) => {
    for (const ground of ['--c-bg', '--c-surface', '--c-surface-2', '--c-tray', '--c-hero-bg', '--c-sidebar-bg', '--c-blue-pale']) {
      expect(contrast(hex(scheme, '--c-focus'), hex(scheme, ground)), ground).toBeGreaterThanOrEqual(3);
    }
    // Inside the navigation surfaces the ring is rebound to --c-side-focus (stronger there).
    for (const ground of ['--c-sidebar-bg', '--c-sidebar-hover', '--c-side-sub']) {
      expect(contrast(hex(scheme, '--c-side-focus'), hex(scheme, ground)), ground).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(['light', 'dark'] as const)('%s: the skip link, drawn over the sidebar, has a fill that shows on it and readable text', (scheme) => {
    const layout = readFileSync(join(src, 'styles', 'layout.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const body = /(?:^|\})\s*\.skip-link\s*\{([^}]*)\}/.exec(layout)?.[1] ?? '';
    const fill = /background:\s*var\((--[\w-]+)\)/.exec(body)?.[1] ?? '';
    const ink = /(?:^|;)\s*color:\s*var\((--[\w-]+)\)/.exec(body)?.[1] ?? '';
    expect(fill).not.toBe('');
    expect(contrast(hex(scheme, fill), hex(scheme, '--c-sidebar-bg')), `${fill} on the sidebar`).toBeGreaterThanOrEqual(3);
    expect(contrast(hex(scheme, ink), hex(scheme, fill)), `${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
  });

  it('every navigation surface (sidebar, rail flyout aside, bottom bar, sheet) rebinds --c-focus to --c-side-focus', () => {
    const layout = readFileSync(join(src, 'styles', 'layout.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = /([^{}]+)\{[^{}]*--c-focus:\s*var\(--c-side-focus\)[^{}]*\}/.exec(layout)?.[1] ?? '';
    for (const surface of ['.sidebar', '.bottom-bar', '.nav-sheet']) expect(rule, surface).toContain(surface);
  });
});
