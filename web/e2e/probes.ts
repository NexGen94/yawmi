import { expect, type Page } from '@playwright/test';

import { HIJRI, pictographs } from './text-rules';

// V3-11: the checks the matrix (matrix.ts, matrix-*.spec.ts) runs on every route besides those of a11y.ts and shots.ts.
// helpers.spec.ts proves that each of them can fail.

/** The cell of the matrix is the one it claims: the window is `width` wide, the shell has the layout of
 *  that width, and the page is drawn in `scheme` (a pale background in the light scheme, a deep one in the
 *  dark). Without it a theme pinned by a saved setting would make every dark cell silently light. */
export async function expectScheme(page: Page, cell: { width: number; scheme: 'light' | 'dark' }): Promise<void> {
  const drawn = await page.evaluate(() => {
    const [r, g, b] = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number) as [number, number, number];
    const shell = document.querySelector('.shell');
    return {
      width: window.innerWidth,
      dark: matchMedia('(prefers-color-scheme: dark)').matches,
      brightness: (r + g + b) / 3,
      layout: shell?.getAttribute('data-layout') ?? null,
    };
  });
  expect(drawn.width, 'the window width of the cell').toBe(cell.width);
  expect(drawn.dark, 'prefers-color-scheme of the cell').toBe(cell.scheme === 'dark');
  if (cell.scheme === 'dark') expect(drawn.brightness, 'the brightness of the page background').toBeLessThan(80);
  else expect(drawn.brightness, 'the brightness of the page background').toBeGreaterThan(200);
  if (drawn.layout !== null) expect(drawn.layout, 'the layout of the shell').toBe(cell.width >= 640 ? 'wide' : 'narrow');
}

/** The letters of the Arabic (101) layout, by the US letter on the same key. */
const ARABIC_LETTERS: Readonly<Record<string, string>> = {
  q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', u: 'ع', i: 'ه', o: 'خ', p: 'ح',
  a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م',
  z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة',
};

/** The keys of the US layout and what the Arabic (101) layout types with the same physical key. */
const KEYS: readonly { code: string; latin: string; arabic: string }[] = [
  ...'qwertyuiopasdfghjklzxcvbnm'.split('').map((c) => ({ code: `Key${c.toUpperCase()}`, latin: c, arabic: '' })),
  ...'0123456789'.split('').map((d) => ({ code: `Digit${d}`, latin: d, arabic: d })),
  { code: 'Slash', latin: '/', arabic: 'ظ' },
  { code: 'Period', latin: '.', arabic: 'ز' },
  { code: 'Comma', latin: ',', arabic: 'و' },
  { code: 'Semicolon', latin: ';', arabic: 'ك' },
  { code: 'Quote', latin: "'", arabic: 'ط' },
  { code: 'BracketLeft', latin: '[', arabic: 'ج' },
  { code: 'BracketRight', latin: ']', arabic: 'د' },
  { code: 'Backslash', latin: '\\', arabic: '\\' },
  { code: 'Minus', latin: '-', arabic: '-' },
  { code: 'Equal', latin: '=', arabic: '=' },
  { code: 'Backquote', latin: '`', arabic: 'ذ' },
].map((k) => (k.arabic !== '' ? k : { ...k, arabic: ARABIC_LETTERS[k.latin] ?? k.latin }));


/** Keys that are not characters: none of them may do anything from the page itself either. Escape is the one
 *  key the app answers with the focus on the page (it dismisses a notice, D-171), and is left out. */
const NAMED = ['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete', 'F1', 'F2'];

/** The legacy `keyCode` (and `which`) of each physical key, by its `code`: a handler written against them
 *  (`e.keyCode === 75`) must meet them too. A constructed KeyboardEvent leaves both 0, so they are set on it. */
const KEY_CODES: Readonly<Record<string, number>> = {
  ...Object.fromEntries('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => [`Key${c}`, c.charCodeAt(0)])),
  ...Object.fromEntries('0123456789'.split('').map((d) => [`Digit${d}`, 48 + Number(d)])),
  Slash: 191, Period: 190, Comma: 188, Semicolon: 186, Quote: 222, BracketLeft: 219, BracketRight: 221,
  Backslash: 220, Minus: 189, Equal: 187, Backquote: 192,
  Enter: 13, Space: 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35,
  PageUp: 33, PageDown: 34, Backspace: 8, Delete: 46, F1: 112, F2: 113,
};

/** D-171: no key is a shortcut. With the focus on the page itself (nothing focused), every letter, digit
 *  and sign of both the US and the Arabic layout, and the keys that are not characters, plain and with
 *  Shift, Ctrl, Alt, Meta and Ctrl+Shift, are dispatched as the browser dispatches them (keydown then
 *  keyup, from the body). None may be taken (`preventDefault`), change the address, open a dialog, menu or
 *  layer, or move the focus. The events are made in the page, so the Arabic `key` values reach the app as
 *  they would from an Arabic keyboard (Playwright types the US layout only). */
export async function expectNoGlobalShortcut(page: Page): Promise<void> {
  const report = await page.evaluate(
    ({ keys, named, codes }) => {
      (document.activeElement as HTMLElement | null)?.blur();
      const before = { url: location.href, focus: document.activeElement };
      const open = (): string[] =>
        [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open], .layer')]
          .filter((el) => (el as HTMLElement).offsetParent !== null || getComputedStyle(el).position === 'fixed')
          .map((el) => `${el.getAttribute('role') ?? el.tagName.toLowerCase()} «${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}»`);
      const openBefore = new Set(open());
      const mods = [{}, { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { ctrlKey: true, shiftKey: true }];
      const events: { code: string; key: string }[] = [];
      for (const k of keys) {
        events.push({ code: k.code, key: k.latin }, { code: k.code, key: k.arabic });
        if (k.code === 'Slash') events.push({ code: k.code, key: '?' }, { code: k.code, key: '؟' });
      }
      for (const key of named) events.push({ code: key === ' ' ? 'Space' : key, key });
      const taken: string[] = [];
      for (const { code, key } of events) {
        for (const mod of mods) {
          const names = Object.keys(mod).map((m) => ({ shiftKey: 'Shift', ctrlKey: 'Ctrl', altKey: 'Alt', metaKey: 'Meta' })[m]);
          const label = `${names.map((n) => `${n}+`).join('')}«${key}»`;
          const make = (type: string): KeyboardEvent => {
            const event = new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true, composed: true, ...mod });
            const legacy = codes[code] ?? 0;
            Object.defineProperty(event, 'keyCode', { value: legacy });
            Object.defineProperty(event, 'which', { value: legacy });
            return event;
          };
          const target = document.activeElement ?? document.body;
          if (!target.dispatchEvent(make('keydown'))) taken.push(label);
          target.dispatchEvent(make('keyup'));
          if (location.href !== before.url) return { problem: `${label} changed the address to ${location.href}` };
          if (document.activeElement !== before.focus) {
            const el = document.activeElement;
            return { problem: `${label} moved the focus to ${el?.tagName.toLowerCase()} «${(el?.textContent ?? '').trim().slice(0, 24)}»` };
          }
          const opened = open().filter((o) => !openBefore.has(o));
          if (opened.length) return { problem: `${label} opened ${opened.join(', ')} (a dialog, menu or layer)` };
        }
      }
      return { problem: taken.length ? `keys taken by the page (preventDefault): ${taken.slice(0, 12).join(' ')}` : null };
    },
    { keys: KEYS, named: NAMED, codes: KEY_CODES },
  );
  expect(report.problem, 'no key is a shortcut (D-171)').toBeNull();
}

/** Under `prefers-reduced-motion: reduce` nothing moves: no running animation or transition, from CSS or a
 *  script, lasts longer than an instant. A CSS rule that the global reduction (layout.css) does not reach,
 *  or an `element.animate()` that does not ask, is found here. Call it with the motion emulated and the page
 *  settled. */
export async function expectStillUnderReducedMotion(page: Page): Promise<void> {
  const moving = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'running' || a.pending)
      .filter((a) => {
        const active = a.effect?.getComputedTiming().activeDuration;
        return typeof active === 'number' ? active > 1 : true;
      })
      .map((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'script';
        const where = target ? `${target.tagName.toLowerCase()}${target.id ? '#' + target.id : ''}${target.className ? '.' + String(target.className).split(' ')[0] : ''}` : '?';
        return `${name} on ${where} (${String(a.effect?.getComputedTiming().activeDuration)} ms)`;
      }),
  );
  expect(moving, 'animations running under reduced motion').toEqual([]);
}

/** D-159 and D-171 #12, on the page as drawn: no Hijri date and no colour emoji in what a person sees or
 *  hears, the text, the names given in attributes (aria-label, title, alt, placeholder) and what CSS draws
 *  with `content`. The unit guards read the source; this reads what the source made of the data. */
export async function expectNoHijriOrEmoji(page: Page): Promise<void> {
  const said = await page.evaluate(() => {
    const parts = [document.body.innerText, document.title];
    for (const el of document.body.querySelectorAll('[aria-label], [title], [alt], [placeholder], [aria-description], [aria-roledescription]')) {
      for (const name of ['aria-label', 'title', 'alt', 'placeholder', 'aria-description', 'aria-roledescription']) parts.push(el.getAttribute(name) ?? '');
    }
    for (const el of document.body.querySelectorAll('*')) {
      for (const pseudo of ['::before', '::after']) {
        const content = getComputedStyle(el, pseudo).content;
        if (content && content !== 'none' && content !== 'normal') parts.push(content);
      }
    }
    return parts.join('\n');
  });
  const hijri = HIJRI.exec(said)?.[0] ?? null;
  expect(hijri, 'a Hijri date or month on the page (D-159)').toBeNull();
  expect([...new Set(pictographs(said))], 'colour emoji or pictographs on the page (D-171 #12)').toEqual([]);
}
