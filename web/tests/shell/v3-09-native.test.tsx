// @vitest-environment happy-dom
// V3-09, SonarCloud reliability: the controls of the session pages are native ones, and nothing that is not a control
// listens to the pointer or the keys. A style card is chosen by its radio, whose hit area covers the card (CSS), not by a
// click on the card; the answers after a meditation are a fieldset; a style sheet names a selector once.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/preact';
import { describe, expect, it } from 'vitest';

import { PATTERN_CODES } from '../../src/breath/patterns';
import { StyleGrid } from '../../src/pages/breath/PatternPicker';

const src = (path: string): string =>
  readFileSync(resolve(import.meta.dirname, `../../src/${path}`), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (css: string, selector: string): string => {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.[\]()':]/g, '\\$&')}\\s*\\{`));
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};
const selectors = (css: string): string[] => [...css.matchAll(/(?:^|\n)([^@\s{}][^{}]*?)\s*\{/g)].map((m) => (m[1] ?? '').trim());

describe('V3-09: native controls on the session pages', () => {
  it('a style card has no click of its own: its radio covers the card', () => {
    const { container } = render(<StyleGrid pattern={PATTERN_CODES[0] ?? PATTERN_CODES[1]!} onChange={() => undefined} />);
    const cards = container.querySelectorAll('.style-card');
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card.getAttribute('role'), 'a card is not a control').toBeNull();
    const source = src('pages/breath/PatternPicker.tsx');
    expect(source).not.toMatch(/class="style-card"[^>]*onClick/);
    const css = src('pages/breath/breath.css');
    expect(rule(css, '.style-card')).toMatch(/position:\s*relative;/);
    const cover = rule(css, '.style-card-radio::after');
    expect(cover).toMatch(/content:\s*'';/);
    expect(cover).toMatch(/position:\s*absolute;/);
    expect(cover).toMatch(/inset:\s*0;/);
  });

  it('the guide of the meditation listens to the keys on its summary, not on the details', () => {
    const source = src('pages/meditate/Idle.tsx');
    expect(source).not.toMatch(/<details[^>]*onKeyDown/);
    expect(source).toMatch(/<summary[^>]*onKeyDown/);
  });

  it('the answers after a meditation are a fieldset', () => {
    const source = src('pages/meditate/Session.tsx');
    expect(source).toMatch(/<fieldset class="med-answers"/);
    expect(source).not.toMatch(/role="group"/);
    expect(rule(src('pages/meditate/meditate.css'), '.med-answers')).toMatch(/border:\s*0;/);
  });

  it('the review style sheet names .review-entry-title once', () => {
    const list = selectors(src('pages/review/review.css')).filter((s) => s === '.review-entry-title');
    expect(list).toHaveLength(1);
  });
});
