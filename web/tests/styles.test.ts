import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { pwaOptions } from '../pwa.config';

const webRoot = resolve(import.meta.dirname, '..');
const src = join(webRoot, 'src');
const styles = join(src, 'styles');
const read = (path: string): string => readFileSync(path, 'utf8');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const cssFiles = walk(src).filter((file) => file.endsWith('.css'));
const tokens = join(styles, 'tokens.css');
const rel = (path: string): string => relative(webRoot, path).replaceAll('\\', '/');

// Every color value tokens.css holds: the beach palette (#71), the light :root block and the two dark
// blocks (prefers-color-scheme, and the chosen data-theme="dark"), which hold the same values.
const PALETTE = [
  '#16404D',
  '#DDA853',
  '#FBF7EA',
  '#FFFEFB',
  '#102F39',
  '#4F646C',
  '#A6CDC6',
  '#E6F0EE',
  '#B4442C',
  '#A63A26',
  '#FAE3DA',
  '#EFECDF',
  '#F4EEDC',
  '#E9E1C8',
  '#E3DFCF',
  '#6B7D7A',
  '#FBF5DD',
  '#FFFFFF',
  '#1F5160',
  '#765010',
  '#F7E6C4',
  '#7A5110',
  '#F8DCCB',
  '#102F3970',
  '#102F390F',
  '#102F3957',
  '#2A1B02',
  '#2F7A78',
  '#2A5260',
  '#F6FAFA',
  '#B9D4D6',
  '#335A65',
  '#4A6E78',
  '#DCEBE8',
  '#1F5560',
  '#46928E',
  '#0B222A',
  '#12303A',
  '#F7F5EA',
  '#AFC7CC',
  '#4C8A88',
  '#1D4755',
  '#FF9478',
  '#FFB3A1',
  '#4A281E',
  '#1E4150',
  '#1B3F4B',
  '#24505E',
  '#2C4B55',
  '#6F96A0',
  '#0A2029',
  '#BEDCD6',
  '#EFC27A',
  '#45371B',
  '#F2B880',
  '#4B2E20',
  '#02090CB8',
  '#00000000',
  '#8CC7BF',
  '#071920',
  '#142D35',
  '#AECBD0',
  '#33707F',
  '#17363F',
  '#2A4A53',
  '#33706F',
  '#C3E2DC',
];

// #rgb, #rgba, #rrggbb, #rrggbbaa that are not part of a longer word or an HTML entity.
const hexColor = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const colorFunction = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
// CSS custom property declarations: `--name: value;`
const declaration = /(--[\w-]+)\s*:\s*([^;}]+);/g;

// Detectors are plain functions or patterns so that their own tests can prove each rule catches
// a violation.
const physicalProperty =
  /(?:^|[\s;{])(?:left|right)\s*:|(?<![\w-])(?:margin|padding|border|inset|scroll-margin|scroll-padding)-(?:left|right)\b|border-(?:top|bottom)-(?:left|right)-radius|(?:float|clear|text-align)\s*:\s*(?:left|right)\b/im;
// Values that name a physical side: `background-position: left top`, `transform-origin: right`.
const physicalValue =
  /(?<![\w-])(?:background-position|object-position|mask-position|transform-origin|text-align-last)\s*:[^;}]*\b(?:left|right)\b/im;

// CSS named colors (CSS Color Level 4), without the non-colors transparent and currentColor.
const NAMED_COLORS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown ' +
    'burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan ' +
    'darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid ' +
    'darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet ' +
    'deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ' +
    'ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki ' +
    'lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow ' +
    'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine ' +
    'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise ' +
    'mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab ' +
    'orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru ' +
    'pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown ' +
    'seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan ' +
    'teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
);

/** Named colors used as a value, ignoring comments, quoted strings and url(). */
function colorKeywords(css: string): string[] {
  const plain = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/url\([^)]*\)/gi, '')
    .replace(/"[^"]*"|'[^']*'/g, '');
  const found: string[] = [];
  for (const [, , value] of plain.matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    for (const word of (value ?? '').toLowerCase().match(/[a-z]+(?:-[a-z]+)*/g) ?? []) {
      if (NAMED_COLORS.has(word)) found.push(word);
    }
  }
  return found;
}

const pkg = join(webRoot, 'node_modules', '@fontsource', 'ibm-plex-sans-arabic');
const squash = (text: string): string => text.replace(/\s+/g, '');

// The package's own 400.css and 600.css hold the unicode-range of each subset.
function packageRange(subset: string, weight: string): string {
  const css = read(join(pkg, `${weight}.css`));
  const start = css.indexOf(`/* ibm-plex-sans-arabic-${subset}-${weight}-normal */`);
  const block = start === -1 ? '' : css.slice(start, css.indexOf('}', start));
  return squash(/unicode-range:\s*([^;]+);/.exec(block)?.[1] ?? '');
}

/** unicode-range text as sorted, merged [from, to] code point intervals. The minifier rewrites
 *  U+0600-06FF as U+6?? and U+0000-00FF as U+??, so ranges are compared by meaning, not text. */
function codePointRanges(text: string): string {
  const spans: [number, number][] = [];
  for (const [, from, to] of text.matchAll(/U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/gi)) {
    const start = parseInt((from ?? '').replace(/\?/g, '0'), 16);
    const end = to ? parseInt(to, 16) : parseInt((from ?? '').replace(/\?/g, 'f'), 16);
    spans.push([start, end]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span[0] <= last[1] + 1) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  }
  return merged.map(([a, b]) => a.toString(16) + '-' + b.toString(16)).join(',');
}

const darkQuery = '@media (prefers-color-scheme: dark)';

/** The declarations of tokens.css: the whole file (a later declaration wins), only the light :root
 *  block before the dark media query, or only the dark block. */
function tokenMap(scope: 'all' | 'light' | 'dark' = 'all'): Map<string, string> {
  const text = read(tokens);
  const split = text.indexOf(darkQuery);
  const part = scope === 'all' ? text : scope === 'light' ? text.slice(0, split) : text.slice(split);
  const map = new Map<string, string>();
  for (const [, name, value] of part.matchAll(declaration)) {
    map.set(name ?? '', (value ?? '').trim());
  }
  return map;
}

describe('the style checks read every stylesheet of the app (R-handover M-20)', () => {
  it('not only src/styles: the page and chart stylesheets are in the list', () => {
    const names = cssFiles.map(rel);
    expect(names).toContain('src/styles/components.css');
    expect(names.some((name) => name.startsWith('src/pages/') && name.endsWith('.css'))).toBe(true);
    expect(names.some((name) => name.startsWith('src/charts/'))).toBe(true);
    expect(cssFiles).toHaveLength(walk(src).filter((file) => file.endsWith('.css')).length);
  });
});

describe('physical direction is banned in src/styles', () => {
  it('the checker flags the properties the plan names and the physical values', () => {
    for (const bad of [
      'a{left:0}',
      'a{right:0}',
      'a{margin-left:1px}',
      'a{padding-right:1px}',
      'a{text-align:left}',
      'a{text-align: right}',
      'a{float:left}',
      'a{float: right}',
    ]) {
      expect(bad).toMatch(physicalProperty);
    }
    for (const bad of [
      'a{background-position:left top}',
      'a{background-position: 100% right}',
      'a{transform-origin:right}',
      'a{object-position: left}',
    ]) {
      expect(bad).toMatch(physicalValue);
    }
    for (const good of [
      'a{text-align:start}',
      'a{float:inline-start}',
      'a{background-position:center}',
      'a{inset-inline-start:0}',
      'a{padding-inline:max(env(safe-area-inset-left),env(safe-area-inset-right))}',
    ]) {
      expect(good).not.toMatch(physicalProperty);
      expect(good).not.toMatch(physicalValue);
    }
  });

  it('has the files that 4b and 4c fill', () => {
    for (const name of ['tokens.css', 'base.css', 'components.css', 'layout.css', 'index.css']) {
      expect(existsSync(join(styles, name)), name).toBe(true);
    }
  });

  it.each(cssFiles.map((file) => [rel(file), file] as const))(
    '%s has no physical direction (left, right, margin-left, padding-right, text-align, float, positions)',
    (_name, file) => {
      expect(read(file)).not.toMatch(physicalProperty);
      expect(read(file)).not.toMatch(physicalValue);
    },
  );
});

describe('colors live in tokens.css only', () => {
  it('tokens.css holds exactly the values of the beach palette (#71)', () => {
    const found = new Set([...read(tokens).matchAll(hexColor)].map((m) => m[0].toUpperCase()));
    expect([...found].sort()).toEqual([...PALETTE].sort());
  });

  it('every hex color anywhere under src/ is in tokens.css and nowhere else', () => {
    const offenders: string[] = [];
    for (const file of walk(src)) {
      if (file === tokens) continue;
      if (!/\.(css|ts|tsx|html|svg)$/.test(file)) continue;
      for (const match of read(file).matchAll(hexColor)) offenders.push(`${rel(file)}: ${match[0]}`);
    }
    expect(offenders).toEqual([]);
  });

  it('the keyword checker flags named colors and spares non-colors', () => {
    for (const bad of ['a{color:red}', 'a{background:white}', 'a{border:1px solid Black}', 'a{fill:rebeccapurple}']) {
      expect(colorKeywords(bad), bad).not.toEqual([]);
    }
    for (const good of [
      'a{color:var(--c-ink)}',
      'a{background:transparent}',
      'a{color:currentColor}',
      'a{font-family:"Red Hat Display", system-ui}',
      'a{background:url(white.png)}',
      '/* color: red; */ a{display:grid}',
      'a{margin:0}',
    ]) {
      expect(colorKeywords(good), good).toEqual([]);
    }
  });

  it('the function checker flags rgb() and hsl()', () => {
    for (const bad of ['a{color:rgb(1,2,3)}', 'a{color:RGBA(0 0 0 / .5)}', 'a{color:hsl(10 20% 30%)}']) {
      expect(bad).toMatch(colorFunction);
    }
    expect('a{color:var(--c-ink)}').not.toMatch(colorFunction);
  });

  it('no stylesheet other than tokens.css names a color (red, white, ...)', () => {
    for (const file of cssFiles) {
      if (file === tokens) continue;
      expect(colorKeywords(read(file)), rel(file)).toEqual([]);
    }
  });

  it('no stylesheet other than tokens.css writes a color function (rgb, hsl, oklch, color-mix)', () => {
    for (const file of cssFiles) {
      if (file === tokens) continue;
      expect(read(file), rel(file)).not.toMatch(colorFunction);
    }
  });

  it('every var(--...) used in a stylesheet is defined in tokens.css, or is a per-element value a component sets itself', () => {
    const defined = new Set(tokenMap().keys());
    // A per-element value (a lane's height, a bar's offset) is declared in a stylesheet or set from a
    // component through the style prop (`'--lanes-h': ...`); it is not a colour or a size of the system.
    for (const file of walk(src)) {
      if (/\.css$/.test(file)) {
        for (const [, name] of read(file).matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)) defined.add(name ?? '');
      } else if (/\.tsx?$/.test(file)) {
        for (const [, name] of read(file).matchAll(/['"`](--[\w-]+)['"`]\s*:/g)) defined.add(name ?? '');
      }
    }
    for (const file of cssFiles) {
      for (const [, name] of read(file).matchAll(/var\((--[\w-]+)/g)) {
        expect(defined.has(name ?? ''), `${rel(file)} uses ${name}`).toBe(true);
      }
    }
  });
});

describe('tokens.css values (the beach palette, #71)', () => {
  // The light :root block.
  const expected: Record<string, string> = {
    '--c-bg': '#FBF7EA',
    '--c-surface': '#FFFEFB',
    '--c-ink': '#102F39',
    '--c-ink-2': '#4F646C',
    '--c-blue': '#16404D',
    '--c-blue-light': '#A6CDC6',
    '--c-blue-pale': '#E6F0EE',
    '--c-signal': '#B4442C',
    '--c-signal-ink': '#A63A26',
    '--c-signal-bg': '#FAE3DA',
    '--c-tray': '#EFECDF',
    '--c-surface-2': '#F4EEDC',
    '--c-surface-3': '#E9E1C8',
    '--c-seg-on': '#16404D',
    '--c-border': '#E3DFCF',
    '--c-line': '#6B7D7A',
    '--c-hero-bg': '#FBF5DD',
    '--c-hero-border': '#DDA853',
    '--c-on-accent': '#FFFFFF',
    '--c-blue-hover': '#1F5160',
    '--c-sand': '#765010',
    '--c-sand-soft': '#F7E6C4',
    '--c-amber': '#7A5110',
    '--c-amber-soft': '#F8DCCB',
    '--c-scrim': '#102F3970',
    '--c-shadow': '#102F390F',
    '--c-shadow-deep': '#102F3957',
    '--c-warm': '#DDA853',
    '--c-on-warm': '#2A1B02',
    '--c-warm-ink': '#7A5110',
    '--c-calm': '#2F7A78',
    '--c-sidebar-bg': '#16404D',
    '--c-sidebar-hover': '#2A5260',
    '--c-side-ink': '#F6FAFA',
    '--c-side-muted': '#B9D4D6',
    '--c-side-pill': '#FBF5DD',
    '--c-side-pill-ink': '#102F39',
    '--c-side-sub': '#335A65',
    '--c-side-line': '#4A6E78',
    '--c-side-focus': '#FBF5DD',
    '--c-scale-1': '#DCEBE8',
    '--c-scale-2': '#A6CDC6',
    '--c-scale-3': '#2F7A78',
    '--c-scale-4': '#1F5560',
    '--c-scale-5': '#102F39',
    '--card-shadow': '0 1px 2px var(--c-shadow), 0 14px 30px -22px var(--c-shadow-deep)',
    '--font': '"IBM Plex Sans Arabic", system-ui, sans-serif',
    '--font-code': '"Segoe UI", system-ui, Arial, sans-serif',
    '--fs-title': '30px',
    '--fs-title-lg': '38px',
    '--fs-section': '17px',
    '--fs-body': '15px',
    '--fs-note': '13px',
    '--fs-min': '11px',
    '--fs-num': '22px',
    '--fs-num-lg': '56px',
    '--lh': '1.5',
    '--sp-1': '4px',
    '--sp-2': '8px',
    '--sp-3': '12px',
    '--sp-4': '16px',
    '--sp-5': '20px',
    '--sp-6': '24px',
    '--sp-7': '32px',
    '--sp-8': '40px',
    '--radius-card': '18px',
    '--radius-hero': '18px',
    '--radius-row': '14px',
    '--radius-field': '14px',
    '--radius-item': '10px',
    '--radius-pill': '999px',
    '--ease': 'cubic-bezier(.22, 1, .36, 1)',
    '--t-fast': '180ms',
    '--t-mid': '320ms',
    '--t-slow': '700ms',
    '--hit': '44px',
    '--sidebar-w': '236px',
    '--rail-w': '80px',
    '--content-max': '1120px',
    '--c-focus': '#46928E',
  };

  // The dark block (@media (prefers-color-scheme: dark)): only color tokens and the focus rings change.
  const expectedDark: Record<string, string> = {
    '--c-bg': '#0B222A',
    '--c-surface': '#12303A',
    '--c-ink': '#F7F5EA',
    '--c-ink-2': '#AFC7CC',
    '--c-blue': '#A6CDC6',
    '--c-blue-light': '#4C8A88',
    '--c-blue-pale': '#1D4755',
    '--c-signal': '#FF9478',
    '--c-signal-ink': '#FFB3A1',
    '--c-signal-bg': '#4A281E',
    '--c-tray': '#1E4150',
    '--c-surface-2': '#1B3F4B',
    '--c-surface-3': '#24505E',
    '--c-seg-on': '#A6CDC6',
    '--c-border': '#2C4B55',
    '--c-line': '#6F96A0',
    '--c-hero-bg': '#1D4755',
    '--c-hero-border': '#DDA853',
    '--c-on-accent': '#0A2029',
    '--c-blue-hover': '#BEDCD6',
    '--c-sand': '#EFC27A',
    '--c-sand-soft': '#45371B',
    '--c-amber': '#F2B880',
    '--c-amber-soft': '#4B2E20',
    '--c-scrim': '#02090CB8',
    '--c-shadow': '#00000000',
    '--c-shadow-deep': '#00000000',
    '--c-warm': '#DDA853',
    '--c-on-warm': '#2A1B02',
    '--c-warm-ink': '#EFC27A',
    '--c-calm': '#8CC7BF',
    '--c-sidebar-bg': '#071920',
    '--c-sidebar-hover': '#142D35',
    '--c-side-ink': '#F6FAFA',
    '--c-side-muted': '#AECBD0',
    '--c-side-pill': '#33707F',
    '--c-side-pill-ink': '#F7F5EA',
    '--c-side-sub': '#17363F',
    '--c-side-line': '#2A4A53',
    '--c-side-focus': '#DDA853',
    '--c-scale-1': '#1D4755',
    '--c-scale-2': '#33706F',
    '--c-scale-3': '#8CC7BF',
    '--c-scale-4': '#C3E2DC',
    '--c-scale-5': '#F7F5EA',
    '--card-shadow': 'none',
    '--c-focus': '#DDA853',
  };

  it('the dark block is a prefers-color-scheme media query', () => {
    expect(read(tokens)).toContain(darkQuery);
  });

  it.each(Object.entries(expected))('%s is %s', (name, value) => {
    expect(tokenMap('light').get(name)).toBe(value);
  });

  it.each(Object.entries(expectedDark))('dark %s is %s', (name, value) => {
    expect(tokenMap('dark').get(name)).toBe(value);
  });

  it('the five-step scale is monotonic in lightness in both schemes, each step apart from the next, and steps 3 to 5 are 3 to 1 on the surface', () => {
    const luminance = (hex: string): number => {
      const [r, g, b] = [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    for (const [scope, direction] of [['light', -1], ['dark', 1]] as const) {
      const map = tokenMap(scope);
      const steps = [1, 2, 3, 4, 5].map((i) => luminance(map.get(`--c-scale-${i}`) ?? ''));
      const surface = luminance(map.get('--c-surface') ?? '');
      for (let i = 1; i < steps.length; i += 1) {
        const [prev, next] = [steps[i - 1] as number, steps[i] as number];
        expect(Math.sign(next - prev), `${scope} step ${i + 1}`).toBe(direction);
        expect(ratio(prev, next), `${scope} steps ${i} and ${i + 1}`).toBeGreaterThanOrEqual(1.2);
      }
      for (const step of steps.slice(2)) expect(ratio(step, surface), scope).toBeGreaterThanOrEqual(3);
    }
  });

  it('declares nothing the design does not list', () => {
    expect([...tokenMap('light').keys()].sort()).toEqual(Object.keys(expected).sort());
    expect([...tokenMap('dark').keys()].sort()).toEqual(Object.keys(expectedDark).sort());
    expect([...tokenMap().keys()].sort()).toEqual(Object.keys(expected).sort());
  });
});

describe('index.css', () => {
  const index = read(join(styles, 'index.css'));
  const imports = [...index.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');
  const faces = [...index.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
  const field = (block: string, name: string): string =>
    new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? '';

  it('imports tokens, base, components, layout in that order, then styles the body from tokens', () => {
    expect(imports).toEqual(['./tokens.css', './base.css', './components.css', './layout.css']);
    expect(index).toMatch(
      /body\s*\{[^}]*font-family:\s*var\(--font\);[^}]*background:\s*var\(--c-bg\);[^}]*color:\s*var\(--c-ink\);[^}]*\}/s,
    );
  });

  it('self-hosts the Arabic and Latin subsets of weights 400 and 600, no other weight or subset', () => {
    // The package's per-subset stylesheets carry no unicode-range, so they are not imported.
    expect(imports.filter((name) => name.startsWith('@fontsource/'))).toEqual([]);
    const seen = faces.map(
      (block) => `${/-(arabic|latin)-\d+-normal\.woff2/.exec(block)?.[1]}-${field(block, 'font-weight')}`,
    );
    expect(seen.sort()).toEqual(['arabic-400', 'arabic-600', 'latin-400', 'latin-600']);
  });

  it.each([
    ['arabic', '400'],
    ['arabic', '600'],
    ['latin', '400'],
    ['latin', '600'],
  ])('the %s %s face has swap, its own unicode-range and files that exist', (subset, weight) => {
    const block = faces.find((b) => b.includes(`-${subset}-${weight}-normal.woff2`)) ?? '';
    expect(block, 'face is declared').not.toBe('');
    expect(field(block, 'font-family')).toBe("'IBM Plex Sans Arabic'");
    expect(field(block, 'font-display')).toBe('swap');
    expect(field(block, 'font-weight')).toBe(weight);
    expect(field(block, 'font-style')).toBe('normal');
    expect(squash(field(block, 'unicode-range'))).toBe(packageRange(subset, weight));
    expect(packageRange(subset, weight)).toMatch(/^U\+/);
    for (const ext of ['woff2', 'woff']) {
      expect(existsSync(join(pkg, 'files', `ibm-plex-sans-arabic-${subset}-${weight}-normal.${ext}`))).toBe(true);
    }
  });

  it('keeps font files out of the service worker precache list', () => {
    const patterns = (pwaOptions as { injectManifest?: { globPatterns?: string[] } }).injectManifest?.globPatterns;
    // Unset means the plugin default (js, css, html). If someone sets it, no font extension.
    for (const pattern of patterns ?? []) expect(pattern).not.toMatch(/woff2?|ttf|otf/);
  });

  it('sets numeric text from the number tokens in tabular figures', () => {
    expect(index).toMatch(
      /\.num\s*\{[^}]*font-size:\s*var\(--fs-num\);[^}]*font-variant-numeric:\s*tabular-nums;[^}]*\}/s,
    );
    expect(index).toMatch(
      /\.num-lg\s*\{[^}]*font-size:\s*var\(--fs-num-lg\);[^}]*font-variant-numeric:\s*tabular-nums;[^}]*\}/s,
    );
  });
});

describe('the built CSS (vite build)', () => {
  it('declares both subsets at 400 and 600 with unicode-range and swap, and no font in the precache', () => {
    const out = mkdtempSync(join(tmpdir(), 'yawmi-font-build-'));
    try {
      const viteBin = join(webRoot, 'node_modules', 'vite', 'bin', 'vite.js');
      const run = spawnSync(process.execPath, [viteBin, 'build', '--outDir', out, '--emptyOutDir'], {
        cwd: webRoot,
        encoding: 'utf8',
      });
      expect(run.status, run.stderr + run.stdout).toBe(0);

      const assets = join(out, 'assets');
      const css = readdirSync(assets)
        .filter((file) => file.endsWith('.css'))
        .map((file) => read(join(assets, file)))
        .join('\n');
      const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
      expect(faces).toHaveLength(4);
      const seen = new Set<string>();
      for (const block of faces) {
        const subset = /-(arabic|latin)-\d+-normal-[\w-]+\.woff2/.exec(block)?.[1] ?? '';
        const weight = /font-weight:\s*(\d+)/.exec(block)?.[1] ?? '';
        expect(subset, block).not.toBe('');
        expect(block).toMatch(/font-display:\s*swap/);
        const range = /unicode-range:([^;}]+)/.exec(block)?.[1] ?? '';
        expect(range, block).not.toBe('');
        expect(codePointRanges(range), subset + ' ' + weight).toBe(codePointRanges(packageRange(subset, weight)));
        seen.add(subset + '-' + weight);
      }
      expect([...seen].sort()).toEqual(['arabic-400', 'arabic-600', 'latin-400', 'latin-600']);

      expect(readdirSync(assets).filter((file) => file.endsWith('.woff2'))).toHaveLength(4);
      expect(read(join(out, 'sw.js'))).not.toMatch(/woff/);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('main.tsx', () => {
  it('loads the aggregate stylesheet, not base.css alone', () => {
    const main = read(join(src, 'main.tsx'));
    expect(main).toContain("import './styles/index.css'");
    expect(main).not.toContain("'./styles/base.css'");
  });
});

describe('media queries (Task 24)', () => {
  it('use width, never inline-size or block-size: those are container features, and a rule under them never applies', () => {
    const all = walk(src).filter((file) => file.endsWith('.css'));
    expect(all.length).toBeGreaterThan(10);
    for (const file of all) {
      const text = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [query] of text.matchAll(/@media[^{]*\{/g)) {
        expect(query, `${rel(file)}`).not.toMatch(/(?:min-|max-)?(?:inline|block)-size\s*[:<>=]/);
      }
    }
  });
});

describe('a segmented track that may wrap is not a pill (R-handover M-17)', () => {
  it('the radius of the track is the one-row capsule, not 999px', () => {
    const rule = /^\.segmented \{[^}]*\}/m.exec(read(join(styles, 'components.css')))?.[0] ?? '';
    expect(rule).toContain('flex-wrap: wrap');
    expect(rule).not.toMatch(/radius-pill|999px/);
    expect(rule).toMatch(/border-radius: calc\(var\(--hit\) \/ 2 \+ var\(--sp-1\)\)/);
  });
});

describe('the browser chrome follows the page colour (R-handover m-9)', () => {
  const tokenBlocks = read(tokens);
  const light = /:root\s*\{[^}]*--c-bg:\s*(#[0-9A-Fa-f]{6})/.exec(tokenBlocks)?.[1] ?? '';
  const dark = /prefers-color-scheme:\s*dark[\s\S]*?--c-bg:\s*(#[0-9A-Fa-f]{6})/.exec(tokenBlocks)?.[1] ?? '';
  const html = read(join(webRoot, 'index.html'));

  it('reads two different page colours from the tokens', () => {
    expect(light).toMatch(/^#/);
    expect(dark).toMatch(/^#/);
    expect(light.toLowerCase()).not.toBe(dark.toLowerCase());
  });

  it('the manifest takes the light page colour, not a placeholder white', () => {
    expect(pwaOptions.manifest.theme_color.toLowerCase()).toBe(light.toLowerCase());
    expect(pwaOptions.manifest.background_color.toLowerCase()).toBe(light.toLowerCase());
  });

  it('index.html gives the status bar the light and the dark page colour, each for its scheme', () => {
    const metas = [...html.matchAll(/<meta name="theme-color"[^>]*>/g)].map((m) => m[0]);
    expect(metas).toHaveLength(2);
    expect(metas.find((m) => m.includes('prefers-color-scheme: light'))?.toLowerCase()).toContain(`content="${light.toLowerCase()}"`);
    expect(metas.find((m) => m.includes('prefers-color-scheme: dark'))?.toLowerCase()).toContain(`content="${dark.toLowerCase()}"`);
  });

  it('has a description, and a robots.txt that keeps the private app out of search', () => {
    expect(html).toMatch(/<meta name="description" content="[^"]{10,}"/);
    expect(read(join(webRoot, 'public', 'robots.txt'))).toMatch(/User-agent: \*\s+Disallow: \/\s*$/);
  });
});

describe('the keyboard shortcuts are not shown where there is no keyboard (R-handover m-3)', () => {
  it('settings.css hides the card on a narrow or a touch screen', () => {
    const css = read(join(src, 'pages', 'settings', 'settings.css'));
    expect(css).toMatch(/@media \(max-width: 899px\), \(hover: none\) \{\s*\.settings-page \.settings-shortcuts \{\s*display: none;/);
    expect(read(join(src, 'pages', 'settings', 'ShortcutsSection.tsx'))).toContain('settings-shortcuts');
  });
});

describe('layout polish of R-handover m-2', () => {
  it('the phone gets the four domain tiles two by two on Home: the one-column rule is for the wide side column only', () => {
    const css = read(join(src, 'pages', 'home', 'home.css'));
    expect(css).toMatch(/@media \(width >= 900px\) \{\s*\.home-side \.domain-grid \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  });

  it('the breathing safety note has no fixed measure that leaves a gutter in its card', () => {
    expect(read(join(src, 'pages', 'breath', 'breath.css'))).not.toMatch(/\.breath-safety \{[^}]*max-inline-size/);
  });
});
