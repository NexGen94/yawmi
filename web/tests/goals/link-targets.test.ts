import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// R-handover M-3 (WCAG 2.5.8, the 44px rule of the app): the links of the goals pages were lines of
// text, «تفاصيل المخرج» 91×24. Each link that stands alone in a tree, a table cell or a fact list is a
// 44px target in both axes.

const pages = join(resolve(import.meta.dirname, '..', '..'), 'src', 'pages', 'goals');
const css = ['goals.css', 'detail.css'].map((name) => readFileSync(join(pages, name), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

function bodyOf(selector: string): string {
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, head]) =>
    (head ?? '').split(',').some((part) => part.trim() === selector),
  );
  return rule?.[2] ?? '';
}

describe('the links of the goals pages are 44px targets', () => {
  it.each(['.tree-link a', '.data-table td a', '.gd-facts a'])('%s', (selector) => {
    const body = bodyOf(selector);
    expect(body, selector).toMatch(/display:\s*inline-flex/);
    expect(body, selector).toMatch(/align-items:\s*center/);
    expect(body, selector).toMatch(/min-block-size:\s*var\(--hit\)/);
    expect(body, selector).toMatch(/min-inline-size:\s*var\(--hit\)/);
  });
});
