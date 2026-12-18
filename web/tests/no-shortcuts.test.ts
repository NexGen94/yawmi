import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// D-171: no keyboard shortcut anywhere. The keys are Tab, Enter, Space and Escape, plus the usual arrows inside a
// widget (D-183: a choice group answers no Home and no End). This reads the source; e2e/matrix-routes.spec.ts presses
// every key on every route (expectNoGlobalShortcut in e2e/probes.ts) and sees what the source made of it.
//  1. A listener for keys on the whole document or window is a shortcut unless it is reviewed and listed below
//     with what it answers (Escape on a notice or a layer, the Tab trap of a layer).
//  2. Every key a handler compares (`event.key === 'X'`, after a case change or not, a list tested with
//     `.includes(event.key)`, `case 'X'` of a `switch (event.key)` or of a `switch (key)` on a key passed on, a
//     map of keys) is one of the keys above. Home, End, PageUp and PageDown are the standard keys of two widgets
//     only, the slider and the grid of a habit's year (WAI-ARIA APG), and of no choice group; each is seen using
//     them, so the allowance cannot outlive its widget. No handler reads `event.code` (the physical key, the same
//     on every layout), `keyCode`, `which` or `charCode`, or tests the key against a list kept elsewhere.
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

/** A listener for keys on the whole page: `addEventListener('keydown' …)` on the document, its body or root, the
 *  window (`window`, `globalThis`, `self`, `top`, `parent`) or with no target (the global one), and an
 *  `onkeydown = …` set on one of them or bare. A listener on an element (`el.addEventListener`) is not one. */
function globalKeyListeners(text: string): string[] {
  const target = String.raw`(?:(?<![\w$.])(?:document(?:\.body|\.documentElement)?|window|globalThis|self|top|parent)\.|(?<![\w$.]))`;
  const added = [...text.matchAll(new RegExp(String.raw`${target}addEventListener\(\s*['"\`](key(?:down|up|press))['"\`]`, 'g'))];
  const set = [...text.matchAll(new RegExp(String.raw`${target}onkey(down|up|press)\s*=(?!=)`, 'g'))];
  return [...added.map((m) => m[1] as string), ...set.map((m) => `key${m[1] as string}`)];
}

/** The names a keyboard event goes by in a handler. */
const EVENT = String.raw`(?:event|e|ev|evt|ke|key(?:board)?Event)`;
/** A key read from an event (`event.key`, `event.key.toLowerCase()`), or a bare or destructured `key` (a
 *  parameter that a handler passed `event.key` to, `const { key } = event`). */
const KEY_READ = String.raw`(?:(?<![\w$.])${EVENT}\.key|(?<![\w$.])key|\b\w+\.key)(?:\.to(?:Lower|Upper)Case\(\))?`;

/** A value that names a key of the keyboard: one character, or a named key of KeyboardEvent.key. A bare `key`
 *  (or `x.key` of another object) is counted only when compared with one of these, so a storage key or a
 *  section named `key` is not read as a key of the keyboard. */
function keyLike(value: string): boolean {
  return (
    [...value].length === 1 ||
    /^(?:Arrow(?:Up|Down|Left|Right)|Home|End|Page(?:Up|Down)|Tab|Enter|Escape|Esc|Backspace|Delete|Insert|Space|Spacebar|F\d{1,2}|Key[A-Z]|Digit\d|Numpad\w+|Shift|Control|Alt|Meta|ContextMenu)$/.test(value)
  );
}

/** The cases of the block that starts at `from` (just past its opening brace). */
function blockAt(text: string, from: number): [string, number] {
  let depth = 1;
  let i = from;
  while (i < text.length && depth > 0) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') depth -= 1;
    i += 1;
  }
  return [text.slice(from, i - 1), i];
}

/** The keys `text` compares: `x.key === 'X'` (or !==, ==, after a case change), the strings of an inline list
 *  tested with `.includes(x.key)`, the cases of a `switch (x.key)` or `switch (key)`, and the names of a map of
 *  keys (an object literal with an arrow, Escape or Enter among its properties, read as
 *  `keys[event.key]`). A compare on the event itself counts whatever the value; one on a bare or other `key`
 *  counts when the value names a key (keyLike). */
function comparedKeys(text: string): string[] {
  const out: string[] = [];
  const onEvent = (read: string): boolean => new RegExp(String.raw`^${EVENT}\.key`).test(read);
  for (const m of text.matchAll(new RegExp(String.raw`(${KEY_READ})\s*[!=]==?\s*(['"])((?:(?!\2).)*)\2`, 'g'))) {
    const value = m[3] as string;
    if (onEvent(m[1] as string) || keyLike(value)) out.push(value);
  }
  for (const m of text.matchAll(new RegExp(String.raw`\[([^\[\]]*)\]\s*\.includes\(\s*(${KEY_READ})\s*\)`, 'g'))) {
    const values = [...(m[1] as string).matchAll(/(['"])((?:(?!\1).)*)\1/g)].map((v) => v[2] as string);
    if (onEvent(m[2] as string) || values.some(keyLike)) out.push(...values);
  }
  for (const m of text.matchAll(new RegExp(String.raw`switch\s*\(\s*(${KEY_READ})\s*\)\s*\{`, 'g'))) {
    const [body] = blockAt(text, (m.index ?? 0) + m[0].length);
    const cases = [...body.matchAll(/\bcase\s+(['"])((?:(?!\1).)*)\1/g)].map((c) => c[2] as string);
    if (onEvent(m[1] as string) || cases.some(keyLike)) out.push(...cases);
  }
  for (const m of text.matchAll(/\{(?=[^{}]*?['"]?\b(?:ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Escape|Enter)['"]?\s*:)/g)) {
    let [body] = blockAt(text, (m.index ?? 0) + 1);
    // the properties at the top level of the literal: blank out the nested blocks first
    while (/\{[^{}]*\}/.test(body)) body = body.replace(/\{[^{}]*\}/g, '');
    for (const p of body.matchAll(/(?:^|,)\s*(?:(['"])((?:(?!\1).)*)\1|([A-Za-z_$][\w$]*))\s*:/g)) out.push((p[2] ?? p[3]) as string);
  }
  return out;
}

/** What no handler may read, since the key it names is not the one typed or the code is legacy: the physical
 *  key (`event.code`, the same on every layout, so a shortcut on the Arabic one), `keyCode`, `which` and
 *  `charCode`, and a key tested against a list kept elsewhere (`KEYS.includes(event.key)`, `KEYS.has(…)`), which
 *  this scan cannot read. */
function bannedKeyFields(text: string): string[] {
  const fields = [...text.matchAll(new RegExp(String.raw`(?<![\w$.])${EVENT}\.(?:code|keyCode|which|charCode)\b`, 'g'))].map((m) => m[0]);
  const legacy = [...text.matchAll(/\b\w+\.(?:keyCode|which)\b|\b\w+\.charCode\b(?!At)/g)].map((m) => m[0]).filter((f) => !fields.includes(f));
  const lists = [...text.matchAll(new RegExp(String.raw`\b[\w$.]+\.(?:includes|has|indexOf)\(\s*(?:${EVENT}\.(?:key|code))\s*\)`, 'g'))].map((m) => m[0]);
  return [...fields, ...legacy, ...lists];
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

  it('keeps the allowance of each widget live: the slider and the year grid are seen comparing their Home, End and page keys', () => {
    for (const name of Object.keys(WIDGETS)) {
      const text = files.find((f) => f.name === name)?.text;
      expect(text, `${name} exists`).toBeDefined();
      expect(comparedKeys(text ?? '').filter((k) => WIDGET_KEYS.has(k)).sort(), name).toEqual([...WIDGET_KEYS].sort());
    }
  });

  it('reads no physical, legacy or listed-elsewhere key (event.code, keyCode, which, charCode, KEYS.includes(event.key))', () => {
    const banned = files.flatMap(({ name, text }) => bannedKeyFields(text).map((field) => `${name}: ${field}`));
    expect(banned).toEqual([]);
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

  it('finds a listener on any global target, a bare one, and an onkey… handler set on one', () => {
    expect(globalKeyListeners("globalThis.addEventListener('keydown', go)")).toEqual(['keydown']);
    expect(globalKeyListeners("self.addEventListener('keyup', go)")).toEqual(['keyup']);
    expect(globalKeyListeners("document.body.addEventListener('keydown', go)")).toEqual(['keydown']);
    expect(globalKeyListeners("document.documentElement.addEventListener('keypress', go)")).toEqual(['keypress']);
    expect(globalKeyListeners("addEventListener('keydown', go)")).toEqual(['keydown']);
    expect(globalKeyListeners('window.onkeydown = go;')).toEqual(['keydown']);
    expect(globalKeyListeners('document.onkeyup = (e) => go(e);')).toEqual(['keyup']);
    expect(globalKeyListeners('onkeydown = go;')).toEqual(['keydown']);
    expect(globalKeyListeners("wrap.addEventListener('keydown', go); el.onkeydown = go;")).toEqual([]);
  });

  it('finds a key compared after a case change, in a list, by a destructured or bare name, and in a switch on a bare name', () => {
    expect(comparedKeys("if (event.key.toLowerCase() === 'k') open();")).toContain('k');
    expect(comparedKeys("if (['k', 'Escape'].includes(event.key)) open();")).toEqual(['k', 'Escape']);
    expect(comparedKeys("const { key } = event; if (key === '/') open();")).toEqual(['/']);
    expect(comparedKeys("function step(key: string) { return key === 'Home' ? 0 : 1; }")).toEqual(['Home']);
    expect(comparedKeys("switch (key) { case 'PageUp': a(); break; case 'ArrowLeft': b(); }")).toEqual(['PageUp', 'ArrowLeft']);
    // a key of something else (a storage key, a section) is not a key of the keyboard
    expect(comparedKeys("if (key === 'overdue') a(); switch (key) { case 'later': b(); }")).toEqual([]);
  });

  it('finds every name of a map of keys, a character as much as a word', () => {
    expect(comparedKeys("const keys = { ArrowLeft: () => move(1), '/': () => search(), k: () => open() };")).toEqual(['ArrowLeft', '/', 'k']);
  });

  it('finds the legacy and the physical key fields, which no handler may read', () => {
    expect(bannedKeyFields("if (event.code === 'KeyK') open();")).toEqual(['event.code']);
    expect(bannedKeyFields('if (e.keyCode === 75) open();')).toEqual(['e.keyCode']);
    expect(bannedKeyFields('if (ev.which === 75) open();')).toEqual(['ev.which']);
    expect(bannedKeyFields('const c = evt.charCode;')).toEqual(['evt.charCode']);
    expect(bannedKeyFields("if (KEYS.includes(event.key)) open();")).toEqual(['KEYS.includes(event.key)']);
    expect(bannedKeyFields("if (error.code === 'x') a(); const n = s.charCodeAt(0);")).toEqual([]);
  });
});
