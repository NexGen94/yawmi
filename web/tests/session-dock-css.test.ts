// V3-13: the notice and the running session's bar never cover each other. The dock of the notices stands at
// --dock-offset from the bottom of the window, and while a session runs (html.has-sess) that offset clears the bar, on
// a desk and on a phone. The layout itself is measured by e2e/session-shell.spec.ts; this pins the rules that jsdom
// cannot see, so `npm test` alone catches their loss.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(join(__dirname, '..', 'src', 'styles', path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const components = read('components.css');

/** The --dock-offset of every `html.has-sess` rule of the stylesheet, in order. */
const offsets = [...components.matchAll(/html\.has-sess\s*\{([^}]*)\}/g)]
  .map((m) => /--dock-offset:\s*([^;]+);/.exec(m[1] ?? '')?.[1]?.trim())
  .filter((v): v is string => v !== undefined);

describe('the dock of the notices while a session runs', () => {
  it('the height of the session bar is one token: its 44px control, two 8px paddings and its border', () => {
    expect(components).toMatch(/--sess-bar-h:\s*calc\(var\(--hit\) \+ 2 \* var\(--sp-2\) \+ 2px\);/);
  });

  it('on a desk the dock stands above the bar, which sits 24px up', () => {
    expect(offsets[0]).toBe('calc(var(--sp-6) + var(--sess-bar-h) + var(--sp-3))');
  });

  it('on a phone the dock stands above the bar, which sits 84px up over the floating tabs', () => {
    const phone = components.slice(components.indexOf('@media (width < 640px)'));
    expect(phone).toMatch(/html\.has-sess\s*\{\s*--dock-offset:\s*calc\(84px \+ var\(--sess-bar-h\) \+ var\(--sp-3\) \+ env\(safe-area-inset-bottom\)\);/);
    expect(offsets).toHaveLength(2);
  });

  it('the page ends above the raised notice', () => {
    expect(read('layout.css')).toMatch(/html\.has-sess \.shell \.page:has\(\.toast\)\s*\{\s*padding-block-end:\s*calc\(var\(--dock-offset\) \+ 3 \* var\(--sp-8\)\);/);
  });
});
