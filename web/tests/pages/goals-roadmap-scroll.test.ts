// @vitest-environment happy-dom
// The panel of «الخارطة» opens on today and keeps a focused goal in sight (V2-P6). This replaces the plan-year
// window of charts/Timeline: the board shows the present first, the rest of the plan one scroll away.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { centre, reveal } from '../../src/pages/goals/timeline/scroll';

type Box = { left: number; right: number; width: number; height: number };
const box = (left: number, right: number, height = 20): Box => ({ left, right, width: right - left, height });

/** A panel 400 px wide at 0..400, its column of names 100 px wide at its inline start, scrolled by `scrollLeft`. */
function panel(direction: 'rtl' | 'ltr'): { panel: HTMLElement; side: HTMLElement } {
  const p = document.createElement('section');
  const s = document.createElement('div');
  vi.spyOn(p, 'getBoundingClientRect').mockReturnValue(box(0, 400) as DOMRect);
  vi.spyOn(s, 'getBoundingClientRect').mockReturnValue(box(direction === 'rtl' ? 300 : 0, direction === 'rtl' ? 400 : 100) as DOMRect);
  let scroll = 0;
  Object.defineProperty(p, 'scrollLeft', { get: () => scroll, set: (v: number) => (scroll = v), configurable: true });
  vi.stubGlobal('getComputedStyle', () => ({ direction }));
  return { panel: p, side: s };
}

const at = (left: number, right: number, height = 20): Element => {
  const el = document.createElement('i');
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(box(left, right, height) as DOMRect);
  return el;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('opening on today', () => {
  it('brings the line of today to the middle of the part the column of names leaves free (RTL: 0..300)', () => {
    const { panel: p, side } = panel('rtl');
    centre(p, side, at(900, 902));
    expect(p.scrollLeft).toBe(901 - 150);
  });

  it('does nothing before the panel is laid out', () => {
    const { panel: p, side } = panel('rtl');
    centre(p, side, at(0, 0, 0));
    expect(p.scrollLeft).toBe(0);
  });
});

describe('a focused goal is kept in sight', () => {
  it('scrolls as little as it takes, and not at all for a goal already in the free part', () => {
    const { panel: p, side } = panel('rtl');
    reveal(p, side, at(100, 200));
    expect(p.scrollLeft).toBe(0);
    reveal(p, side, at(250, 350));
    expect(p.scrollLeft).toBe(350 - (300 - 16));
  });

  it('a goal wider than the free part shows where it starts, its right end in RTL', () => {
    const { panel: p, side } = panel('rtl');
    reveal(p, side, at(-500, 900));
    expect(p.scrollLeft).toBe(900 - (300 - 16));
  });
});

describe('the column of names', () => {
  it('stays at the start of the panel while the plot scrolls under it', () => {
    const css = readFileSync(resolve('src/pages/goals/timeline/roadmap.css'), 'utf8');
    const rule = css.slice(css.indexOf('.rm-side {'), css.indexOf('}', css.indexOf('.rm-side {')));
    expect(rule).toContain('position: sticky;');
    expect(rule).toContain('inset-inline-start: 0;');
  });

  // V3-13 (D-188): on a phone the column is 132px and a name was cut on one line with an ellipsis. As V3-00's `.rt-name`
  // does, a name now wraps, two lines inside its 44px row (the rows of the plot keep their height).
  it('a goal name wraps to two lines in its row instead of one cut line', () => {
    const css = readFileSync(resolve('src/pages/goals/timeline/roadmap.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    // the rule of the selector alone (not a list it shares with another)
    const body = (sel: string): string => new RegExp(`(^|\\n)${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css.replace(/,\s*\n/g, ', '))?.[2] ?? '';
    const goal = body('.rm-side-goal');
    expect(goal).toContain('white-space: normal;');
    expect(goal).not.toContain('text-overflow: ellipsis');
    const name = body('.rm-side-name');
    expect(name).toContain('-webkit-line-clamp: 2;');
    expect(name).toContain('line-height: 1.3;');
  });

  it('a goal the browser scrolls to on Tab stops clear of it, not under it', () => {
    const css = readFileSync(resolve('src/pages/goals/timeline/roadmap.css'), 'utf8');
    const rule = css.slice(css.indexOf('.rm-board {'), css.indexOf('}', css.indexOf('.rm-board {')));
    expect(rule).toContain('scroll-padding-inline-start: var(--rm-side);');
  });
});

describe('the ring of a focused goal', () => {
  it('is drawn inside the goal\'s row, so the panel does not cut it at its edges or under the last row', () => {
    const css = readFileSync(resolve('src/pages/goals/timeline/roadmap.css'), 'utf8');
    const at = css.indexOf('.rm-goal:focus-visible {');
    expect(at).toBeGreaterThanOrEqual(0);
    const rule = css.slice(at, css.indexOf('}', at));
    expect(rule).toMatch(/outline-offset: -\d+px;/);
  });
});
