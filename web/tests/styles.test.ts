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
  '#F2F5F8',
  '#FFFFFF',
  '#0E1C28',
  '#2E3B46',
  '#266595',
  '#B6D5F0',
  '#DFEFFE',
  '#B63A3F',
  '#A12F35',
  '#FFEBE9',
  '#E8EBEF',
  '#EEF1F5',
  '#DDE0E4',
  '#D6D9DD',
  '#6E7983',
  '#E4F2FE',
  '#5492C5',
  '#0B517F',
  '#984B16',
  '#FEEADF',
  '#735601',
  '#FEE5B3',
  '#0E1C286B',
  '#0E1C2814',
  '#0E1C2840',
  '#F7B28C',
  '#341A09',
  '#437AA6',
  '#92BDE2',
  '#46535E',
  '#FFFFFFBD',
  '#0E1C2817',
  '#0E1C2860',
  '#16293A',
  '#F7F8FC',
  '#B9C8D8',
  '#0E1727',
  '#1C2536',
  '#DAE3F4',
  '#95CAF8',
  '#486D8C',
  '#21384B',
  '#FB817F',
  '#FEC3C0',
  '#472020',
  '#151E2F',
  '#242E40',
  '#384355',
  '#333D50',
  '#909FB9',
  '#1D3040',
  '#5E92BD',
  '#091C2C',
  '#B6DDFE',
  '#F2AB83',
  '#462F23',
  '#F5C761',
  '#453513',
  '#01030EB8',
  '#00000000',
  '#77A4CA',
  '#091121',
  '#1C3041',
  '#C3CEE0',
  '#B6DCFB',
  '#1C2536B8',
  '#FFFFFF14',
  '#000000B3',
  '#070D18',
  '#111B2C',
  '#A9B8CC',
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
    '--c-bg': '#F2F5F8',
    '--c-surface': '#FFFFFF',
    '--c-ink': '#0E1C28',
    '--c-ink-2': '#2E3B46',
    '--c-blue': '#266595',
    '--c-blue-light': '#B6D5F0',
    '--c-blue-pale': '#DFEFFE',
    '--c-signal': '#B63A3F',
    '--c-signal-ink': '#A12F35',
    '--c-signal-bg': '#FFEBE9',
    '--c-tray': '#E8EBEF',
    '--c-surface-2': '#EEF1F5',
    '--c-surface-3': '#DDE0E4',
    '--c-seg-on': '#266595',
    '--c-border': '#D6D9DD',
    '--c-line': '#6E7983',
    '--c-hero-bg': '#E4F2FE',
    '--c-hero-border': '#5492C5',
    '--c-on-accent': '#FFFFFF',
    '--c-blue-hover': '#0B517F',
    '--c-sand': '#984B16',
    '--c-sand-soft': '#FEEADF',
    '--c-amber': '#735601',
    '--c-amber-soft': '#FEE5B3',
    '--c-scrim': '#0E1C286B',
    '--c-shadow': '#0E1C2814',
    '--c-shadow-deep': '#0E1C2840',
    '--c-warm': '#F7B28C',
    '--c-on-warm': '#341A09',
    '--c-warm-ink': '#984B16',
    '--c-calm': '#437AA6',
    '--c-sidebar-bg': '#FFFFFF',
    '--c-sidebar-hover': '#EEF1F5',
    '--c-side-ink': '#0E1C28',
    '--c-side-muted': '#2E3B46',
    '--c-side-pill': '#266595',
    '--c-side-pill-ink': '#FFFFFF',
    '--c-side-sub': '#F2F5F8',
    '--c-side-line': '#D6D9DD',
    '--c-side-focus': '#266595',
    '--c-scale-1': '#DFEFFE',
    '--c-scale-2': '#92BDE2',
    '--c-scale-3': '#437AA6',
    '--c-scale-4': '#266595',
    '--c-scale-5': '#0E1C28',
    '--card-shadow': '0 1px 2px var(--c-shadow), 0 14px 30px -22px var(--c-shadow-deep)',
    '--font': '"IBM Plex Sans Arabic", system-ui, sans-serif',
    '--font-code': '"Segoe UI", system-ui, Arial, sans-serif',
    '--fs-title': '30px',
    '--fs-title-lg': '38px',
    '--fs-section': '17px',
    '--fs-body': '15px',
    '--fs-note': '13px',
    '--fs-small': '12px',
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
    '--c-focus': '#266595',
    '--bg': '#F2F5F8',
    '--tray': '#E8EBEF',
    '--surface': '#FFFFFF',
    '--surface-2': '#EEF1F5',
    '--surface-3': '#DDE0E4',
    '--hair': '#D6D9DD',
    '--border-control': '#6E7983',
    '--ink': '#0E1C28',
    '--ink-2': '#2E3B46',
    '--ink-3': '#46535E',
    '--primary': '#266595',
    '--primary-hover': '#0B517F',
    '--on-primary': '#FFFFFF',
    '--accent': '#266595',
    '--accent-soft': '#DFEFFE',
    '--accent-line': '#B6D5F0',
    '--ok': '#437AA6',
    '--ok-soft': '#DFEFFE',
    '--on-ok': '#FFFFFF',
    '--warm': '#984B16',
    '--warm-soft': '#FEEADF',
    '--warm-ink': '#984B16',
    '--warm-fill': '#F7B28C',
    '--on-warm': '#341A09',
    '--late': '#2E3B46',
    '--late-soft': '#E8EBEF',
    '--err': '#B63A3F',
    '--err-ink': '#A12F35',
    '--err-soft': '#FFEBE9',
    '--amber': '#735601',
    '--amber-soft': '#FEE5B3',
    '--ring': '#266595',
    '--s1': '#DFEFFE',
    '--s2': '#92BDE2',
    '--s3': '#437AA6',
    '--s4': '#266595',
    '--s5': '#0E1C28',
    '--glass': '#FFFFFFBD',
    '--glass-solid': '#FFFFFF',
    '--glass-edge': '#0E1C2817',
    '--side': '#FFFFFF',
    '--nav-cur-bg': '#266595',
    '--nav-cur-ink': '#FFFFFF',
    '--scrim': '#0E1C286B',
    '--shadow-float': '0 1px 2px #0E1C2814, 0 18px 40px -18px #0E1C2860',
    '--immersive': '#0E1C28',
    '--immersive-2': '#16293A',
    '--on-immersive': '#F7F8FC',
    '--on-immersive-2': '#B9C8D8',
    '--sp-10': '40px',
    '--r-panel': '24px',
    '--r-card': '20px',
    '--r-row': '14px',
    '--r-chip': '10px',
    '--r-pill': '9999px',
    '--dur-fast': '120ms',
    '--dur-mid': '200ms',
    '--dur-slow': '320ms',
    '--ease-v3': 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    '--shadow': 'var(--card-shadow)',
    '--font-v3': '"IBM Plex Sans Arabic v3", system-ui, sans-serif',
  };

  // The dark block (@media (prefers-color-scheme: dark)): only color tokens and the focus rings change.
  const expectedDark: Record<string, string> = {
    '--c-bg': '#0E1727',
    '--c-surface': '#1C2536',
    '--c-ink': '#F7F8FC',
    '--c-ink-2': '#DAE3F4',
    '--c-blue': '#95CAF8',
    '--c-blue-light': '#486D8C',
    '--c-blue-pale': '#21384B',
    '--c-signal': '#FB817F',
    '--c-signal-ink': '#FEC3C0',
    '--c-signal-bg': '#472020',
    '--c-tray': '#151E2F',
    '--c-surface-2': '#242E40',
    '--c-surface-3': '#384355',
    '--c-seg-on': '#95CAF8',
    '--c-border': '#333D50',
    '--c-line': '#909FB9',
    '--c-hero-bg': '#1D3040',
    '--c-hero-border': '#5E92BD',
    '--c-on-accent': '#091C2C',
    '--c-blue-hover': '#B6DDFE',
    '--c-sand': '#F2AB83',
    '--c-sand-soft': '#462F23',
    '--c-amber': '#F5C761',
    '--c-amber-soft': '#453513',
    '--c-scrim': '#01030EB8',
    '--c-shadow': '#00000000',
    '--c-shadow-deep': '#00000000',
    '--c-warm': '#F2AB83',
    '--c-on-warm': '#341A09',
    '--c-warm-ink': '#F2AB83',
    '--c-calm': '#77A4CA',
    '--c-sidebar-bg': '#091121',
    '--c-sidebar-hover': '#242E40',
    '--c-side-ink': '#F7F8FC',
    '--c-side-muted': '#DAE3F4',
    '--c-side-pill': '#486D8C',
    '--c-side-pill-ink': '#FFFFFF',
    '--c-side-sub': '#1C2536',
    '--c-side-line': '#333D50',
    '--c-side-focus': '#F2AB83',
    '--c-scale-1': '#1C3041',
    '--c-scale-2': '#486D8C',
    '--c-scale-3': '#77A4CA',
    '--c-scale-4': '#95CAF8',
    '--c-scale-5': '#F7F8FC',
    '--card-shadow': 'none',
    '--c-focus': '#F2AB83',
    '--bg': '#0E1727',
    '--tray': '#151E2F',
    '--surface': '#1C2536',
    '--surface-2': '#242E40',
    '--surface-3': '#384355',
    '--hair': '#333D50',
    '--border-control': '#909FB9',
    '--ink': '#F7F8FC',
    '--ink-2': '#DAE3F4',
    '--ink-3': '#C3CEE0',
    '--primary': '#95CAF8',
    '--primary-hover': '#B6DCFB',
    '--on-primary': '#091C2C',
    '--accent': '#95CAF8',
    '--accent-soft': '#21384B',
    '--accent-line': '#486D8C',
    '--ok': '#77A4CA',
    '--ok-soft': '#1C3041',
    '--on-ok': '#0E1727',
    '--warm': '#F2AB83',
    '--warm-soft': '#462F23',
    '--warm-ink': '#F2AB83',
    '--warm-fill': '#F2AB83',
    '--on-warm': '#341A09',
    '--late': '#DAE3F4',
    '--late-soft': '#242E40',
    '--err': '#FB817F',
    '--err-ink': '#FB817F',
    '--err-soft': '#472020',
    '--amber': '#F5C761',
    '--amber-soft': '#453513',
    '--ring': '#F2AB83',
    '--s1': '#1C3041',
    '--s2': '#486D8C',
    '--s3': '#77A4CA',
    '--s4': '#95CAF8',
    '--s5': '#F7F8FC',
    '--glass': '#1C2536B8',
    '--glass-solid': '#1C2536',
    '--glass-edge': '#FFFFFF14',
    '--side': '#091121',
    '--nav-cur-bg': '#486D8C',
    '--nav-cur-ink': '#FFFFFF',
    '--scrim': '#01030EB8',
    '--shadow-float': '0 20px 48px -16px #000000B3',
    '--immersive': '#070D18',
    '--immersive-2': '#111B2C',
    '--on-immersive': '#F7F8FC',
    '--on-immersive-2': '#A9B8CC',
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

describe('the v3 roles of tokens.css (V3-01, palette D under the names of the approved prototype)', () => {
  // Every v3 colour role, in the order tokens.css writes them: present in the light block and in the dark one.
  const COLOUR_ROLES = [
    '--bg', '--tray', '--surface', '--surface-2', '--surface-3', '--hair', '--border-control', '--ink', '--ink-2', '--ink-3',
    '--primary', '--primary-hover', '--on-primary', '--accent', '--accent-soft', '--accent-line',
    '--ok', '--ok-soft', '--on-ok', '--warm', '--warm-soft', '--warm-ink', '--warm-fill', '--on-warm',
    '--late', '--late-soft', '--err', '--err-ink', '--err-soft', '--amber', '--amber-soft',
    '--ring', '--s1', '--s2', '--s3', '--s4', '--s5', '--glass', '--glass-solid', '--glass-edge',
    '--side', '--nav-cur-bg', '--nav-cur-ink', '--scrim', '--shadow-float',
    '--immersive', '--immersive-2', '--on-immersive', '--on-immersive-2',
  ];
  // A role and the live token that holds the same value in both schemes: palette D stays (D-156, D-170).
  const SAME: [string, string][] = [
    ['--bg', '--c-bg'], ['--tray', '--c-tray'], ['--surface', '--c-surface'], ['--surface-2', '--c-surface-2'],
    ['--surface-3', '--c-surface-3'], ['--hair', '--c-border'], ['--border-control', '--c-line'], ['--ink', '--c-ink'],
    ['--ink-2', '--c-ink-2'], ['--primary', '--c-blue'], ['--on-primary', '--c-on-accent'], ['--accent', '--c-blue'],
    ['--accent-soft', '--c-blue-pale'], ['--accent-line', '--c-blue-light'], ['--ok', '--c-calm'], ['--ok-soft', '--c-scale-1'],
    ['--warm', '--c-warm-ink'], ['--warm-soft', '--c-sand-soft'], ['--warm-ink', '--c-warm-ink'], ['--warm-fill', '--c-warm'],
    ['--on-warm', '--c-on-warm'], ['--late', '--c-ink-2'], ['--err', '--c-signal'], ['--err-soft', '--c-signal-bg'],
    ['--amber', '--c-amber'], ['--amber-soft', '--c-amber-soft'], ['--ring', '--c-focus'],
    ['--s1', '--c-scale-1'], ['--s2', '--c-scale-2'], ['--s3', '--c-scale-3'], ['--s4', '--c-scale-4'], ['--s5', '--c-scale-5'],
    ['--glass-solid', '--c-surface'], ['--side', '--c-sidebar-bg'], ['--nav-cur-bg', '--c-side-pill'],
    ['--nav-cur-ink', '--c-side-pill-ink'], ['--scrim', '--c-scrim'],
  ];
  // Where the prototype's own value is not the live token's: the light one is the same, the dark one is not.
  const SAME_IN_LIGHT: [string, string][] = [['--primary-hover', '--c-blue-hover'], ['--err-ink', '--c-signal-ink']];

  it.each(['light', 'dark'] as const)('%s: every v3 colour role is declared', (scope) => {
    const map = tokenMap(scope);
    for (const name of COLOUR_ROLES) expect(map.has(name), `${scope} ${name}`).toBe(true);
  });

  it.each(['light', 'dark'] as const)('%s: each role is the value of its palette D source', (scope) => {
    const map = tokenMap(scope);
    for (const [role, source] of SAME) expect(map.get(role), `${scope} ${role} is ${source}`).toBe(map.get(source));
  });

  it('light: the two roles the prototype hands out with its own dark value are still D in light', () => {
    const map = tokenMap('light');
    for (const [role, source] of SAME_IN_LIGHT) expect(map.get(role), `${role} is ${source}`).toBe(map.get(source));
  });

  it('lateness is neutral and never red: --late is the second ink, and is not the error', () => {
    for (const scope of ['light', 'dark'] as const) {
      const map = tokenMap(scope);
      expect(map.get('--late')).toBe(map.get('--ink-2'));
      expect(map.get('--late')).not.toBe(map.get('--err'));
      expect(map.get('--late-soft')).not.toBe(map.get('--err-soft'));
    }
  });

  it('tokens.css writes every colour as hex (8 digits when it has an alpha) and no colour function', () => {
    expect(read(tokens)).not.toMatch(colorFunction);
    for (const scope of ['light', 'dark'] as const) {
      const map = tokenMap(scope);
      for (const name of COLOUR_ROLES.filter((n) => n !== '--shadow-float')) {
        expect(map.get(name), `${scope} ${name}`).toMatch(/^#(?:[0-9A-F]{6}|[0-9A-F]{8})$/);
      }
    }
  });

  it('floating glass has a see-through fill and a solid fallback, in both schemes (D-171 #1)', () => {
    for (const scope of ['light', 'dark'] as const) {
      const map = tokenMap(scope);
      expect(map.get('--glass'), scope).toMatch(/^#[0-9A-F]{8}$/);
      expect(map.get('--glass-edge'), scope).toMatch(/^#[0-9A-F]{8}$/);
      expect(map.get('--glass-solid'), scope).toMatch(/^#[0-9A-F]{6}$/);
      expect(map.get('--glass')?.slice(0, 7), scope).toBe(map.get('--glass-solid'));
    }
  });

  it('adds spacing, corners and motion beside the live ones and does not redefine a live name', () => {
    const map = tokenMap('light');
    expect(['--sp-10', '--r-panel', '--r-card', '--r-row', '--r-chip', '--r-pill', '--dur-fast', '--dur-mid', '--dur-slow', '--ease-v3'].map((n) => map.get(n))).toEqual([
      '40px', '24px', '20px', '14px', '10px', '9999px', '120ms', '200ms', '320ms', 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    ]);
    // the prototype's --sp-8 (32px), --ease, --font and --fs-title name other things in the live app
    expect([map.get('--sp-7'), map.get('--sp-8'), map.get('--ease'), map.get('--fs-title')]).toEqual(['32px', '40px', 'cubic-bezier(.22, 1, .36, 1)', '30px']);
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

  const LIVE = "'IBM Plex Sans Arabic'";
  const V3 = "'IBM Plex Sans Arabic v3'";
  const liveFaces = faces.filter((b) => field(b, 'font-family') === LIVE);
  const v3Faces = faces.filter((b) => field(b, 'font-family') === V3);
  const tag = (block: string): string =>
    `${/-(arabic|latin)-\d+-normal\.woff2/.exec(block)?.[1]}-${field(block, 'font-weight')}`;

  it('self-hosts the Arabic and Latin subsets, no other family, weight or subset', () => {
    // The package's per-subset stylesheets carry no unicode-range, so they are not imported.
    expect(imports.filter((name) => name.startsWith('@fontsource/'))).toEqual([]);
    expect(liveFaces.length + v3Faces.length).toBe(faces.length);
  });

  it('the live family declares exactly 400 and 600, as on main: a new weight there would restyle every page', () => {
    expect(liveFaces.map(tag).sort()).toEqual(['arabic-400', 'arabic-600', 'latin-400', 'latin-600']);
    expect(liveFaces.map((b) => field(b, 'font-weight')).sort()).toEqual(['400', '400', '600', '600']);
  });

  it('the opt-in v3 family declares 400, 500, 600 and 700, both subsets', () => {
    expect(v3Faces.map(tag).sort()).toEqual([
      'arabic-400',
      'arabic-500',
      'arabic-600',
      'arabic-700',
      'latin-400',
      'latin-500',
      'latin-600',
      'latin-700',
    ]);
  });

  it('--font stays the live family, --font-v3 names the opt-in one, and nothing but a v3 token uses it yet', () => {
    const tokenText = read(tokens);
    expect(tokenText).toMatch(/--font:\s*"IBM Plex Sans Arabic",\s*system-ui,\s*sans-serif;/);
    expect(tokenText).toMatch(/--font-v3:\s*"IBM Plex Sans Arabic v3",\s*system-ui,\s*sans-serif;/);
    expect(index).not.toMatch(/font-family:\s*var\(--font-v3\)/);
  });

  it.each([
    [LIVE, 'arabic', '400'],
    [LIVE, 'arabic', '600'],
    [LIVE, 'latin', '400'],
    [LIVE, 'latin', '600'],
    [V3, 'arabic', '400'],
    [V3, 'arabic', '500'],
    [V3, 'arabic', '600'],
    [V3, 'arabic', '700'],
    [V3, 'latin', '400'],
    [V3, 'latin', '500'],
    [V3, 'latin', '600'],
    [V3, 'latin', '700'],
  ])('%s: the %s %s face has swap, its own unicode-range and files that exist', (family, subset, weight) => {
    const block =
      faces.find((b) => field(b, 'font-family') === family && b.includes(`-${subset}-${weight}-normal.woff2`)) ?? '';
    expect(block, 'face is declared').not.toBe('');
    expect(field(block, 'font-family')).toBe(family);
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
  it('declares the live family at 400 and 600 and the v3 family at 400 to 700, with unicode-range and swap, and no font in the precache', () => {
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
      expect(faces).toHaveLength(12);
      const seen = { live: new Set<string>(), v3: new Set<string>() };
      for (const block of faces) {
        const subset = /-(arabic|latin)-\d+-normal-[\w-]+\.woff2/.exec(block)?.[1] ?? '';
        const weight = /font-weight:\s*(\d+)/.exec(block)?.[1] ?? '';
        const family = /font-family:\s*["']?([^;"'}]+)["']?\s*[;}]/.exec(block)?.[1]?.trim() ?? '';
        expect(['IBM Plex Sans Arabic', 'IBM Plex Sans Arabic v3'], block).toContain(family);
        expect(subset, block).not.toBe('');
        expect(block).toMatch(/font-display:\s*swap/);
        const range = /unicode-range:([^;}]+)/.exec(block)?.[1] ?? '';
        expect(range, block).not.toBe('');
        expect(codePointRanges(range), subset + ' ' + weight).toBe(codePointRanges(packageRange(subset, weight)));
        seen[family.endsWith('v3') ? 'v3' : 'live'].add(subset + '-' + weight);
      }
      expect([...seen.live].sort()).toEqual(['arabic-400', 'arabic-600', 'latin-400', 'latin-600']);
      expect([...seen.v3].sort()).toEqual([
        'arabic-400',
        'arabic-500',
        'arabic-600',
        'arabic-700',
        'latin-400',
        'latin-500',
        'latin-600',
        'latin-700',
      ]);

      // 12 faces, 8 files: the v3 family reuses the 400 and 600 files of the live one.
      expect(readdirSync(assets).filter((file) => file.endsWith('.woff2'))).toHaveLength(8);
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

describe('there are no keyboard shortcuts in the app (D-171)', () => {
  it('settings.css has no card for them, and no component of the shell or the settings is named after them', () => {
    expect(read(join(src, 'pages', 'settings', 'settings.css'))).not.toMatch(/settings-shortcuts/);
    for (const gone of ['pages/settings/ShortcutsSection.tsx', 'shell/ShortcutsDialog.tsx', 'shell/ShortcutsView.tsx', 'shell/ShortKeys.tsx', 'shell/ShortcutKeys.tsx', 'shell/QuickRail.tsx', 'shell/QuickCustomize.tsx', 'shell/quick-actions.ts', 'lib/shortcuts.ts', 'lib/keys.ts']) {
      expect(existsSync(join(src, gone)), gone).toBe(false);
    }
  });
});

describe('layout polish of R-handover m-2', () => {
  it('the phone gets the four domain tiles two by two on Home: the one-column rule is for the wide side column only', () => {
    const css = read(join(src, 'pages', 'home', 'home.css'));
    expect(css).toMatch(/@media \(width >= 1200px\) \{\s*\.home-side \.domain-grid \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  });

  it('the breathing safety note has no fixed measure that leaves a gutter in its card', () => {
    expect(read(join(src, 'pages', 'breath', 'breath.css'))).not.toMatch(/\.breath-safety \{[^}]*max-inline-size/);
  });
});

describe('the line icons of the shell are drawn as outlines', () => {
  // Without `fill: none` an SVG path is filled black: the three theme icons (half disc, sun, moon) became
  // three black blobs and the «سؤال» glyph a solid shape (W9 review, must 4).
  const layout = read(join(styles, 'layout.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleOf = (selector: string): string => {
    for (const match of layout.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selectors = (match[1] ?? '').split(',').map((part) => part.trim());
      if (selectors.includes(selector)) return match[2] ?? '';
    }
    return '';
  };

  it('.theme-icon has fill none and a currentColor stroke', () => {
    const body = ruleOf('.theme-icon');
    expect(body, '.theme-icon rule').toMatch(/fill:\s*none/);
    expect(body).toMatch(/stroke:\s*currentColor/);
    expect(body).toMatch(/stroke-linecap:\s*round/);
    expect(body).toMatch(/stroke-linejoin:\s*round/);
  });

  // The rest of the shell draws its icons with the Icon component (ui/Icon.tsx: fill none, currentColor, round caps),
  // never with a hand-drawn <svg> of its own.
  it('the components of shell/ draw no <svg> of their own, but the theme control of Settings', () => {
    for (const file of walk(join(src, 'shell')).filter((f) => f.endsWith('.tsx'))) {
      if (file.endsWith('ThemeToggle.tsx')) continue;
      expect(read(file), rel(file)).not.toMatch(/<svg\b/);
    }
  });
});
