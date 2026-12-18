import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// D-171: no keyboard shortcut anywhere. The keys are Tab, Enter, Space and Escape, plus the usual arrows inside a
// widget (D-183: a choice group answers no Home and no End). This reads the source; e2e/matrix.spec.ts presses
// every key on every route (expectNoGlobalShortcut in e2e/probes.ts) and sees what the source made of it.
//  1. A listener for keys on the whole document or window is a shortcut unless it is reviewed and listed below
//     with what it answers (Escape on a notice or a layer, the Tab trap of a layer).
//  2. Every key a handler compares (`event.key === 'X'`, `case 'X'` of a `switch (event.key)`) is one of the
//     keys above. Home, End, PageUp and PageDown are the standard keys of two widgets only, the slider and the
//     grid of a habit's year (WAI-ARIA APG), and of no choice group.
//  3. No `accesskey` and no `aria-keyshortcuts`: a key named to the browser or a screen reader is a shortcut too.

const web = resolve(import.meta.dirname, '..');
const src = join(web, 'src');
const rel = (path: string): string => relative(web, path).replaceAll('\\', '/');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const files = walk(src)
  .filter((file) => /\.(?:ts|tsx)$/.test(file))
  .map((file) => ({ name: rel(file), text: readFileSync(file, 'utf8') }));

/** The reviewed listeners for keys on the whole document or window, by file, with what they answer. */
export const GLOBAL_KEY_LISTENERS: Readonly<Record<string, string>> = {
  'src/ui/layer.ts': 'the open layer (dialog, drawer): Escape closes the top one, Tab is kept inside it',
  'src/shell/QuickLog.tsx': 'the open quick log: Escape closes it',
  'src/pages/habits/index.tsx': 'a notice of the habits page: Escape on the notice dismisses it (escapeOnNotice)',
  'src/pages/tasks/index.tsx': 'a notice of the tasks page: Escape on the notice dismisses it (escapeOnNotice)',
  'src/pages/home/useLogNote.ts': 'the note of a quick log on home: Escape on the note dismisses it (escapeOnNotice)',
};

/** The keys any control may answer (D-171). */
const KEYS = new Set(['Tab', 'Enter', ' ', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
/** The widgets whose standard keys include Home, End, PageUp and PageDown (a slider, a grid). */
const WIDGET_KEYS = new Set(['Home', 'End', 'PageUp', 'PageDown']);
const WIDGETS: Readonly<Record<string, string>> = {
  'src/ui/Slider.tsx': 'a slider (role slider): Home and End go to the ends, as the native range does',
  'src/pages/habits/yearGrid.ts': 'the grid of a habit year (role grid): PageUp and PageDown move four weeks, Home and End to the first day and today',
};

/** The listeners of `text` for keys on the document or the window. */
function globalKeyListeners(text: string): string[] {
  return [...text.matchAll(/\b(?:document|window)\.addEventListener\(\s*['"](key(?:down|up|press))['"]/g)].map((m) => m[1] as string);
}

/** The keys `text` compares: `x.key === 'X'` (or !==, ==), the cases of a `switch (x.key)`, and the names of a
 *  map of keys (an object literal with `ArrowLeft: () => …` among its properties, read as `keys[event.key]`). */
function comparedKeys(text: string): string[] {
  const out = [...text.matchAll(/\b(?:event|e|ev|evt|ke|key(?:board)?Event)\.key\s*[!=]==?\s*(['"])((?:(?!\1).)*)\1/g)].map((m) => m[2] as string);
  for (const m of text.matchAll(/switch\s*\(\s*(?:event|e|ev|evt|ke|key(?:board)?Event)\.key\s*\)\s*\{/g)) {
    // the block of the switch, up to its closing brace
    let depth = 1;
    let i = (m.index ?? 0) + m[0].length;
    const start = i;
    while (i < text.length && depth > 0) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}') depth -= 1;
      i += 1;
    }
    for (const c of text.slice(start, i).matchAll(/\bcase\s+(['"])((?:(?!\1).)*)\1/g)) out.push(c[2] as string);
  }
  for (const m of text.matchAll(/\{(?=[^{}]*?['"]?\b(?:ArrowLeft|ArrowRight|ArrowUp|ArrowDown)['"]?\s*:)/g)) {
    let depth = 1;
    let i = (m.index ?? 0) + 1;
    const start = i;
    while (i < text.length && depth > 0) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}') depth -= 1;
      i += 1;
    }
    // the properties at the top level of the literal: blank out the nested blocks first
    let body = text.slice(start, i - 1);
    while (/\{[^{}]*\}/.test(body)) body = body.replace(/\{[^{}]*\}/g, '');
    for (const p of body.matchAll(/(?:^|,)\s*(['"]?)([A-Za-z][A-Za-z0-9]*|\s)\1\s*:/g)) out.push(p[2] as string);
  }
  return out;
}

describe('no keyboard shortcut in the source (D-171)', () => {
  it('reads the source (the scan is not silently empty)', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((f) => comparedKeys(f.text))).toContain('Escape');
  });

  it('listens for keys on the whole document or window only in the reviewed files', () => {
    const found = files.filter((f) => globalKeyListeners(f.text).length > 0).map((f) => f.name);
    expect(found.sort()).toEqual(Object.keys(GLOBAL_KEY_LISTENERS).sort());
  });

  it('the reviewed global listeners answer Escape (and the layer Tab) and nothing else', () => {
    for (const name of Object.keys(GLOBAL_KEY_LISTENERS)) {
      const text = files.find((f) => f.name === name)?.text ?? '';
      const keys = comparedKeys(text);
      const escape = keys.includes('Escape') || /\bescapeOnNotice\(/.test(text);
      expect(escape, `${name} answers Escape`).toBe(true);
      expect(keys.filter((k) => k !== 'Escape' && k !== 'Tab'), name).toEqual([]);
    }
  });

  it('compares no key but Tab, Enter, Space, Escape and the arrows; Home, End and the page keys in the slider and the year grid only', () => {
    const wrong: string[] = [];
    for (const { name, text } of files) {
      for (const key of comparedKeys(text)) {
        if (KEYS.has(key)) continue;
        if (WIDGET_KEYS.has(key) && name in WIDGETS) continue;
        wrong.push(`${name}: «${key}»`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('names no key to the browser or a screen reader (accesskey, aria-keyshortcuts)', () => {
    const named = files.filter((f) => /\baccess[kK]ey\b|aria-keyshortcuts|ariaKeyShortcuts/.test(f.text)).map((f) => f.name);
    expect(named).toEqual([]);
  });
});

describe('the scan of the source can fail', () => {
  it('finds a listener on the document and on the window', () => {
    expect(globalKeyListeners("document.addEventListener('keydown', go)")).toEqual(['keydown']);
    expect(globalKeyListeners('window.addEventListener("keyup", go, true)')).toEqual(['keyup']);
    expect(globalKeyListeners("el.addEventListener('keydown', go)")).toEqual([]);
  });

  it('finds a compared key and the cases of a switch on the key, not those of another switch', () => {
    expect(comparedKeys("if (event.key === 'k' && event.ctrlKey) open();")).toEqual(['k']);
    expect(comparedKeys("if (e.key !== 'Escape') return;")).toEqual(['Escape']);
    expect(comparedKeys("switch (event.key) { case 'Home': a(); break; case '/': { b(); } break; } switch (kind) { case 'draft': c(); }")).toEqual([
      'Home',
      '/',
    ]);
    expect(comparedKeys("const named = line.key === 'cycle';")).toEqual([]);
  });

  it('finds the names of a map of keys, and not the properties of other objects', () => {
    expect(comparedKeys("const keys = { ArrowLeft: () => move(1), ' ': () => pick(), Home: () => { go(1); }, End: () => go(5) };")).toEqual([
      'ArrowLeft',
      ' ',
      'Home',
      'End',
    ]);
    expect(comparedKeys("const style = { color: 'x', Home: 1 };")).toEqual([]);
  });
});
