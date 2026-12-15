import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// V3-01 (D-171 #12): colours reach a screen only through the tokens, and icons are the monochrome line
// icons of src/ui/Icon.tsx, never a colour emoji. Under src/ (every source and asset type of EXTENSIONS)
// nothing but src/styles/tokens.css writes a colour value (a hex, a colour function such as rgb(), hsl(),
// oklch() or color(), or a named colour such as red where a style takes a colour), and nothing writes an
// emoji, spelled out or escaped (\u{1F514}, \uD83D\uDD14, &#x1F514;, &#128276;, a CSS \1F514).
// A static scan cannot see a colour or an emoji that is computed at run time (String.fromCodePoint(n), a
// string joined from parts): that is out of its reach, and the review of a change is where it is caught.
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

export const EXTENSIONS = ['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'css', 'svg', 'html', 'json'] as const;
const SOURCE = new RegExp(`\\.(?:${EXTENSIONS.join('|')})$`);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Every source or asset file under a folder that the scan reads. */
export function listSources(dir: string): string[] {
  return walk(dir).filter((file) => SOURCE.test(file));
}

const files = listSources(src);

// #rgb, #rgba, #rrggbb, #rrggbbaa that are not part of a longer word or an HTML entity (the rule of styles.test.ts).
const HEX = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
// A colour function. color( and light-dark( too: `color(display-p3 1 0 0)` is a colour like any other. The
// lookbehind keeps getColor( and theme.color( out.
const COLOUR_FUNCTION = /(?<![\w.-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color|light-dark|device-cmyk)\(/gi;

// The CSS named colours (transparent and currentColor are keywords, not palette colours, and are not here).
const NAMED_COLOURS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood ' +
    'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray ' +
    'darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen ' +
    'darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue ' +
    'firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew ' +
    'hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
    'lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue ' +
    'mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred ' +
    'midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid ' +
    'palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
    'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue ' +
    'slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
    'whitesmoke yellow yellowgreen'
  ).split(' '),
);

// The properties and attributes that take a colour: color, anything-color (background-color, borderTopColor,
// stop-color), background, border*, outline*, fill, stroke, the shadows, text-decoration, column-rule, filter,
// and a custom property (--x). A named colour is a violation only as the value of one of these: the same word
// as a class name, a variable or a prose word is not.
const PROPERTY =
  String.raw`(?:--[\w-]+|[\w-]*[cC]olor|background|border[\w-]*|outline[\w-]*|fill|stroke|box-?[sS]hadow|text-?[sS]hadow|text-?[dD]ecoration|column-?[rR]ule|filter)`;
const QUOTES = '"\'`';
// css: property: value, and the value may run over lines, up to ; { } or a quote. code: the same on one line.
const DECLARATION = {
  css: new RegExp(String.raw`(?<![\w-])${PROPERTY}\s*:(?!:)\s*([^;{}${QUOTES}]*)`, 'g'),
  code: new RegExp(String.raw`(?<![\w-])${PROPERTY}\s*:(?!:)\s*([^;{}${QUOTES}\n]*)`, 'g'),
};
// key: 'value', key="value", key={cond ? 'a' : 'b'}, "key": "value": the string literals of the value.
const ASSIGNMENT = new RegExp(String.raw`(?<![\w-])${PROPERTY}["']?\s*[:=](?!=)\s*([^,;\n}]*)`, 'g');
const STRING_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g;

/** The named colours in a value: a var() reference keeps its fallback, a url() is dropped. */
function namedIn(value: string): string[] {
  const bare = value.replace(/url\([^)]*\)/gi, '').replace(/var\(\s*--[\w-]+/gi, '');
  return [...bare.matchAll(/(?<![\w-])[a-zA-Z]+(?![\w-])/g)].map((m) => m[0]).filter((w) => NAMED_COLOURS.has(w.toLowerCase()));
}

/**
 * Every raw colour a source text writes: a hex, a colour function, and a named colour where a style takes one.
 * Comments are read too: a colour in a comment is still a second copy of the palette. `kind` is how the text
 * writes declarations: 'css' (a stylesheet, an svg or html file) lets a value run over lines.
 */
export function rawColours(text: string, kind: 'css' | 'code' = 'code'): string[] {
  const named = [
    ...[...text.matchAll(DECLARATION[kind])].flatMap((m) => namedIn(m[1] ?? '')),
    ...[...text.matchAll(ASSIGNMENT)].flatMap((m) =>
      [...(m[1] ?? '').matchAll(STRING_LITERAL)].flatMap((s) => namedIn(s[2] ?? '')),
    ),
  ];
  return [...text.matchAll(HEX), ...text.matchAll(COLOUR_FUNCTION)].map((m) => m[0]).concat(named);
}

const kindOf = (file: string): 'css' | 'code' => (/\.(?:css|svg|html)$/.test(file) ? 'css' : 'code');

// A colour emoji or a pictograph used as an icon: Unicode's Extended_Pictographic and Emoji_Presentation
// (the speech balloons, the bell, the calendar, the clocks, the arrows that are drawn as emoji), the whole
// Miscellaneous Symbols and Dingbats blocks (the check marks, the cross), the variation selector that asks for
// the emoji form, and the keycap. Plain text arrows (U+2190 to U+2193), the geometric bullets and the
// copyright, registered and trade mark signs are text, and are not matched.
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|[☀-➿]|️|⃣/gu;

// The named HTML entities that write a symbol of the Miscellaneous Symbols and Dingbats blocks.
const NAMED_SYMBOLS: Record<string, string> = {
  check: '✓', checkmark: '✓', cross: '✗', star: '☆', starf: '★', bigstar: '★',
  phone: '☎', female: '♀', male: '♂', spades: '♠', spadesuit: '♠', clubs: '♣',
  clubsuit: '♣', hearts: '♥', heartsuit: '♥', diams: '♦', diamondsuit: '♦',
  flat: '♭', natural: '♮', sharp: '♯', sung: '♪', malt: '✠', maltese: '✠',
  sext: '✶',
};

const fromCode = (n: number): string => (n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
const hex = (h: string | undefined): number => Number.parseInt(h ?? '', 16);

/** The text with every escape a source can spell a character with turned into the character. */
export function unescaped(text: string): string {
  return text
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_m, h: string) => fromCode(hex(h)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, h: string) => String.fromCharCode(hex(h)))
    .replace(/&#[xX]([0-9a-fA-F]{1,6});/g, (_m, h: string) => fromCode(hex(h)))
    .replace(/&#(\d{1,7});/g, (_m, d: string) => fromCode(Number.parseInt(d, 10)))
    .replace(/&([A-Za-z]+);/g, (m, name: string) => NAMED_SYMBOLS[name] ?? m)
    .replace(/\\{1,2}([0-9a-fA-F]{1,6})[ \t]?/g, (_m, h: string) => fromCode(hex(h)));
}

/** Every emoji a source text writes, spelled out or escaped (comments included: an emoji in a comment is the next one in a string). */
export function emojis(text: string): string[] {
  return [...unescaped(text).replace(/[©®™]/g, '').matchAll(EMOJI)].map((m) => m[0]);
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

describe('the detectors catch what the first version let through (regressions)', () => {
  it('flag a named colour in a style property, in a stylesheet, an attribute or a string', () => {
    for (const bad of [
      '<div style={{ color: "red" }} />',
      "<p style={{ background: 'tomato' }} />",
      '<p style={{ backgroundColor: "white" }} />',
      "<p style={{ borderTopColor: ok ? 'navy' : 'x' }} />",
      '<svg fill="red" />',
      '<path stroke={"teal"} />',
      "const style = 'color: crimson; padding: 4px';",
      "{ '--accent': 'gold' }",
      '{ "color": "red" }',
      'a{background:white}',
      'a{border:1px solid silver}',
      'a{box-shadow:0 1px 2px black}',
      'a{color:var(--ink, red)}',
      'a{--x: teal}',
      'a{color:RED}',
      'a{border-color:\n  salmon}',
    ]) {
      expect(rawColours(bad, bad.startsWith('a{') ? 'css' : 'code'), bad).not.toEqual([]);
    }
  });

  it('flag the color() function and light-dark()', () => {
    for (const bad of ['a{color:color(display-p3 1 0 0)}', 'a{background:COLOR(srgb 1 0 0)}', 'a{color:light-dark(var(--a), var(--b))}']) {
      expect(rawColours(bad), bad).not.toEqual([]);
    }
  });

  it('spare tokens, keywords, and words that only look like a colour or a property', () => {
    for (const good of [
      'a{color:var(--ink)}',
      'a{color:transparent}',
      'a{fill:currentColor}',
      'a{transition:color .2s}',
      'a{background:url(red.png)}',
      'a{content:"red"}',
      'a{border:1px solid var(--line)}',
      '<i class="red tan" />',
      'const red = 1; const gold = red + 1;',
      '<Badge tone={tone} />',
      '<p style={{ color: tone }} />',
      'if (item.color === "red") return;',
      'getColor(1); theme.color(2);',
      'The colour red is not a style.',
      'const gold: number = 3;',
    ]) {
      expect(rawColours(good, good.startsWith('a{') ? 'css' : 'code'), good).toEqual([]);
    }
  });

  it('flag an escaped emoji: JS, JSX and HTML entities, and CSS escapes', () => {
    for (const bad of [
      '{"\\u{1F514}"}',
      '"\\uD83D\\uDD14"',
      "'\\u2705'",
      "'\\u2714\\uFE0F'",
      '<b>&#x1F514;</b>',
      '<b>&#X1f514;</b>',
      '<b>&#128276;</b>',
      '<b>&hearts;</b>',
      'a::before{content:"\\1F514"}',
      'a::before{content:"\\1f514 "}',
      "const css = 'a::before{content:\"\\\\1F514\"}';",
      '"\\u{1F1F8}\\u{1F1E6}"',
    ]) {
      expect(emojis(bad), bad).not.toEqual([]);
    }
  });

  it('spare escaped text: legal signs, arrows, ellipsis, Arabic, marks, entities and regex escapes', () => {
    for (const good of [
      '"\\u00A9 \\u00AE \\u2122"',
      '"\\u2190 \\u2192"',
      '"\\u2026"',
      '"\\u0627\\u0644"',
      '"\\u200F"',
      '&copy; &amp; &#169; &#8592; &#39; &#x27; &nbsp;',
      'a::before{content:"\\2190"}',
      'const re = /\\d{2}:\\d{2}/; const s = "\\n\\t";',
    ]) {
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

  it('no other source or asset file does', () => {
    const offenders = files
      .filter((file) => rel(file) !== TOKENS)
      .flatMap((file) => rawColours(readFileSync(file, 'utf8'), kindOf(file)).map((hit) => `${rel(file)}: ${hit}`));
    expect(offenders).toEqual([]);
  });

  it('reads every kind of file a colour can hide in: ts, tsx, js, jsx, mjs, cjs, css, svg, html and json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yawmi-scan-'));
    try {
      mkdirSync(join(dir, 'nested'));
      const sample: Record<string, string> = {
        ts: 'const a = { color: "red" };',
        tsx: 'const A = () => <i style={{ background: "#fff" }} />;',
        js: 'el.style.color = "teal";',
        jsx: 'const B = () => <p style={{ color: "color(srgb 1 0 0)" }} />;',
        mjs: 'export const c = { fill: "navy" };',
        cjs: 'module.exports = { stroke: "gold" };',
        css: 'a { background: white }',
        svg: '<svg><path fill="red" /></svg>',
        html: '<p style="color: red">x</p>',
        json: '{ "color": "red" }',
      };
      expect(Object.keys(sample).sort()).toEqual([...EXTENSIONS].sort());
      for (const [ext, text] of Object.entries(sample)) writeFileSync(join(dir, 'nested', `fixture.${ext}`), text);
      writeFileSync(join(dir, 'nested', 'notes.md'), 'color: red #fff');
      const seen = listSources(dir);
      expect(seen.map((f) => f.replaceAll('\\', '/').split('/').pop()).sort()).toEqual(
        EXTENSIONS.map((ext) => `fixture.${ext}`).sort(),
      );
      for (const file of seen) {
        expect(rawColours(readFileSync(file, 'utf8'), kindOf(file)), file).not.toEqual([]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('src/ writes no emoji, but the four files a later task cleans', () => {
  it('reads an emoji that is only escaped, in every kind of file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yawmi-scan-emoji-'));
    try {
      const sample: Record<string, string> = {
        ts: 'const a = "\\u{1F514}";',
        tsx: 'const A = () => <i>{"\\uD83D\\uDD14"}</i>;',
        js: 'el.textContent = "\\u2705";',
        jsx: 'const B = () => <i>&#x1F514;</i>;',
        mjs: 'export const c = "\\u{1F4C5}";',
        cjs: 'module.exports = "\\u{1F514}";',
        css: 'a::before { content: "\\1F514"; }',
        svg: '<svg><text>&#128276;</text></svg>',
        html: '<p>&hearts;</p>',
        json: '{ "icon": "\\u{1F514}" }',
      };
      expect(Object.keys(sample).sort()).toEqual([...EXTENSIONS].sort());
      for (const [ext, text] of Object.entries(sample)) writeFileSync(join(dir, `fixture.${ext}`), text);
      const seen = listSources(dir);
      expect(seen).toHaveLength(EXTENSIONS.length);
      for (const file of seen) expect(emojis(readFileSync(file, 'utf8')), file).not.toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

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
