// @vitest-environment happy-dom
// V3-10A fix round 1, item 6: the /ask page at 1440, 1920 and 390. happy-dom applies the media queries and resolves the
// stylesheets the app ships, but lays nothing out (every box is 0 by 0): these tests prove which rules hold at each
// width. The geometry itself (the card as tall as the window, the thread scrolling, the composer in view, the capped
// reading width) is measured in a real browser by e2e/ask.spec.ts.
import 'fake-indexeddb/auto';

import { cleanup, render, within } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import AskPage from '../../src/pages/ask';
import { json, settings, stubServer } from '../helpers/ai-fixtures';

const src = resolve(import.meta.dirname, '..', '..', 'src');
const css = (...path: string[]): string => readFileSync(join(src, ...path), 'utf8');

function at(width: number, height = 900): HTMLElement {
  (window as unknown as { happyDOM: { setViewport(v: { width: number; height: number }): void } }).happyDOM.setViewport({ width, height });
  const style = document.createElement('style');
  style.textContent = [css('styles', 'tokens.css'), css('styles', 'components.css'), css('styles', 'layout.css'), css('ai', 'ai.css')].join('\n');
  document.head.append(style);
  stubServer({ 'GET /v1/settings': () => json(settings()) });
  const { container } = render(
    <div class="shell">
      <main id="main" class="page">
        <AskPage />
      </main>
    </div>,
  );
  return container as HTMLElement;
}

const one = (root: HTMLElement, selector: string): HTMLElement => {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`no ${selector}`);
  return el;
};
const styleOf = (root: HTMLElement, selector: string): CSSStyleDeclaration => getComputedStyle(one(root, selector));

afterEach(() => {
  cleanup();
  document.head.querySelectorAll('style').forEach((s) => s.remove());
  vi.unstubAllGlobals();
});

describe('/ask at 1440: the conversation card as tall as the window, the thread scrolling, the composer under it', () => {
  it('two columns: the card and the history of the session', () => {
    const root = at(1440);
    expect(styleOf(root, '.ask-page').gridTemplateColumns).toMatch(/260px$/);
  });

  it('the card takes the height of the window under the top bar, never less than a usable height', () => {
    const root = at(1440);
    const main = styleOf(root, '.ask-main');
    expect(main.blockSize).toContain('100dvh');
    expect(main.blockSize).toContain('56px'); // the top bar (--top)
    expect(main.minBlockSize).not.toBe('');
    expect(main.minBlockSize).not.toBe('auto');
  });

  it('inside it the thread scrolls on its own and the composer stays under it', () => {
    const root = at(1440);
    const body = styleOf(root, '.ask-main .ask-body');
    expect(body.overflowY).toBe('auto');
    expect(body.minBlockSize).toBe('0');
    expect(body.flexGrow).toBe('1');
    expect(styleOf(root, '.ask-main .ask-composer').flexShrink).toBe('0');
    // the scrolling part can be reached by keyboard (axe: scrollable-region-focusable)
    expect(one(root, '.ask-main .ask-body').tabIndex).toBe(0);
    expect(one(root, '.ask-main .ask-body').getAttribute('aria-label')).toBe('نص المحادثة');
  });

  it('«محادثة جديدة» stays in the history column; the header copy is hidden', () => {
    const root = at(1440);
    expect(styleOf(root, '.ask-main-new').display).toBe('none');
    expect(styleOf(root, '.ask-new').display).not.toBe('none');
  });
});

describe('/ask at 1920: the reading width is capped', () => {
  it('the thread and the composer keep a readable measure, centred in the card', () => {
    const root = at(1920);
    for (const selector of ['.ask-main .ask-empty', '.ask-main .ask-composer']) {
      const s = styleOf(root, selector);
      expect(s.maxInlineSize).toBe('760px');
      expect(s.getPropertyValue('margin-inline')).toBe('auto');
    }
  });
});

describe('/ask at 390: one column, the page scrolls, «محادثة جديدة» in the card header', () => {
  it('one column, and the card is as tall as what it holds', () => {
    const root = at(390, 844);
    expect(styleOf(root, '.ask-page').gridTemplateColumns).toBe('minmax(0, 1fr)');
    expect(styleOf(root, '.ask-main').blockSize).not.toContain('dvh');
    expect(styleOf(root, '.ask-main .ask-body').overflowY).not.toBe('auto');
  });

  it('«محادثة جديدة» is in the card header, and not twice', () => {
    const root = at(390, 844);
    expect(styleOf(root, '.ask-main-new').display).not.toBe('none');
    expect(one(root, '.ask-main-head').contains(one(root, '.ask-main-new'))).toBe(true);
    expect(one(root, '.ask-main-new').getAttribute('aria-label')).toBe('محادثة جديدة');
    expect(styleOf(root, '.ask-new').display).toBe('none');
  });
});

// Review round 2: at 900×400 the fixed 480px floor pushed the composer below the window. The card now never asks for
// more than the window has, and in a short window the card scrolls as a whole with the composer pinned at its foot.
describe('/ask in a short window (900 × 400): the composer stays in view', () => {
  it('the card is never taller than the window allows: its floor is the window too', () => {
    const root = at(1440);
    const floor = styleOf(root, '.ask-main').minBlockSize;
    expect(floor).toMatch(/^min\(/);
    expect(floor).toContain('100dvh');
  });

  it('the card scrolls as a whole and the composer is pinned at its foot', () => {
    const root = at(900, 400);
    expect(styleOf(root, '.ask-main').overflowY).toBe('auto');
    const composer = styleOf(root, '.ask-main .ask-composer');
    expect(composer.position).toBe('sticky');
    expect(composer.insetBlockEnd || composer.getPropertyValue('inset-block-end')).toBe('0');
    expect(styleOf(root, '.ask-main .ask-body').overflowY).not.toBe('auto');
  });

  it('a window tall enough keeps the thread as the scrolling part', () => {
    const root = at(900, 800);
    expect(styleOf(root, '.ask-main .ask-body').overflowY).toBe('auto');
    expect(styleOf(root, '.ask-main').overflowY).not.toBe('auto');
  });
});

// Review round 3: at 900 × 400 the pinned composer (about 254px: the range on a row of its own, the field, a privacy
// text over three lines) was taller than what the card holds under its header (CI run 50257719731: its foot at
// 407.5px). In a short window the composer is compact: the range collapses into a select on the field's own row, the
// field stays one row tall, and the privacy text keeps one line.
describe('/ask in a short window: the composer is compact enough to fit under the card header', () => {
  const hit = (): string => getComputedStyle(document.documentElement).getPropertyValue('--hit').trim();

  it('the range is a select on the row of the field, not a row of chips', () => {
    const root = at(900, 400);
    const row = one(root, '.ask-main .ask-input');
    const select = within(row).getByRole('combobox', { name: 'نطاق البيانات' }) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['آخر 7 أيام', 'آخر 30 يوماً', 'الدورة كلها']);
    expect(within(root).queryByRole('radiogroup', { name: 'نطاق البيانات' })).toBeNull();
  });

  it('the field stays one row tall', () => {
    const root = at(900, 400);
    expect(styleOf(root, '.ask-main .ask-composer .field-textarea').maxBlockSize).toBe(hit());
  });

  // Review round 4: one line hid about half the disclosure, and a title is out of reach on touch and keyboard, so the
  // privacy text wraps in full; the line beside it stays the settings link, whole.
  it('the privacy text wraps in full (no ellipsis, no title) and the settings link stays whole', () => {
    const root = at(900, 400);
    const text = styleOf(root, '.ask-main .ask-privacy-text');
    expect(text.whiteSpace).not.toBe('nowrap');
    expect(text.textOverflow).not.toBe('ellipsis');
    expect(text.overflow).not.toBe('hidden');
    expect(one(root, '.ask-main .ask-privacy-text').hasAttribute('title')).toBe(false);
    expect(one(root, '.ask-main .ask-privacy-text').textContent).toContain('بيانات النطاق المختار');
    expect(styleOf(root, '.ask-main .ask-privacy-link').flexShrink).toBe('0');
  });

  it('a window tall enough keeps the full composer: the chips, a field that grows, the whole privacy text', () => {
    const root = at(1440, 900);
    expect(within(root).getByRole('radiogroup', { name: 'نطاق البيانات' })).toBeTruthy();
    expect(within(root).queryByRole('combobox', { name: 'نطاق البيانات' })).toBeNull();
    expect(styleOf(root, '.ask-main .ask-composer .field-textarea').maxBlockSize).not.toBe(hit());
    expect(styleOf(root, '.ask-main .ask-privacy-text').whiteSpace).not.toBe('nowrap');
  });

  it('the thread is a focusable scrolling region only where it scrolls', () => {
    const tall = at(1440, 900);
    expect(one(tall, '.ask-main .ask-body').getAttribute('role')).toBe('region');
    cleanup();
    const short = at(900, 400);
    expect(one(short, '.ask-main .ask-body').hasAttribute('tabindex')).toBe(false);
    expect(one(short, '.ask-main .ask-body').hasAttribute('role')).toBe(false);
  });
});
