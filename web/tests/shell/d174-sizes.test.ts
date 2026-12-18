// D-174 (V3-09): the measures that keep the touch limit: the controls of the session bar are 44px (--hit), the page
// has 20px of padding at the sides, and the folded side panel (the icon rail) is 80px, where the V3-00 prototype had
// 36, 20 and 72. Read from the stylesheets, as happy-dom does no layout.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string): string =>
  readFileSync(resolve(import.meta.dirname, `../../src/styles/${name}`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = read('tokens.css');
const layout = read('layout.css');
const rule = (selector: string): string => {
  const at = layout.search(new RegExp(`(^|\\n)${selector.replace(/[.[\]()]/g, '\\$&')}\\s*\\{`));
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return layout.slice(at, layout.indexOf('}', at));
};

describe('D-174: the measures of the controls, the page and the rail', () => {
  it('the touch measure is 44px and the folded panel 80px', () => {
    expect(tokens).toMatch(/--hit:\s*44px;/);
    expect(tokens).toMatch(/--rail-w:\s*80px;/);
    expect(tokens).toMatch(/--sp-5:\s*20px;/);
  });

  it('the pause of the session bar is 44 by 44, and its way back is 44 tall', () => {
    expect(rule('.sess-pause')).toMatch(/inline-size:\s*var\(--hit\);[\s\S]*block-size:\s*var\(--hit\);/);
    expect(rule('.sess-back')).toMatch(/min-block-size:\s*var\(--hit\);/);
  });

  it('every button (the session pages\' «إنهاء», «بدء», pause) is at least 44 by 44', () => {
    const components = read('components.css');
    const btn = components.slice(components.search(/(^|\n)\.btn\s*\{/), components.indexOf('}', components.search(/(^|\n)\.btn\s*\{/)));
    expect(btn).toMatch(/min-block-size:\s*var\(--hit\);/);
    expect(btn).toMatch(/min-inline-size:\s*var\(--hit\);/);
  });

  it('the page keeps 20px at its sides, and the rail is the folded panel at its width', () => {
    expect(rule('.page')).toMatch(/padding-inline:\s*var\(--sp-5\);/);
    expect(layout).toMatch(/--sb:\s*var\(--rail-w\);\s*grid-template-columns:\s*var\(--rail-w\) minmax\(0, 1fr\);/);
  });
});
