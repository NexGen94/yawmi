import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// V3-06 review round 2 (5): a rest day in the weeks around the month lost its hatch, since the
// adjacent-month rule came later and replaced the background image. Both hatches are drawn there.

const css = readFileSync(join(resolve(import.meta.dirname, '..', '..'), 'src/pages/calendar/calendar.css'), 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) return '';
  return css.slice(at, css.indexOf('}', at));
};

describe('the rest hatch', () => {
  it('a rest day of the adjacent month keeps the rest hatch under the adjacent-month one', () => {
    const rest = /repeating-linear-gradient\(45deg[^;]*\)/.exec(rule('.cal-cell.rest'))?.[0];
    expect(rest).toBeTruthy();
    const both = rule('.cal-cell.out.rest');
    expect(both).toContain(rest!);
    // later than the adjacent-month rule, so it is the one that holds
    expect(css.indexOf('.cal-cell.out.rest {')).toBeGreaterThan(css.indexOf('.cal-cell.out {'));
  });
});

// V3-06 cleanup round (Sonar): the cell has no click of its own (a click on a non-interactive element).
// The day's button stretches over the whole cell, and only the lines that open something sit above it.
describe('the day button covers its cell', () => {
  it('its ::after fills the cell, and the opening lines are lifted over it', () => {
    const after = rule('.cal-day::after');
    expect(after).toContain('position: absolute');
    expect(after).toContain('inset: 0');
    expect(rule('.cal-cell')).toContain('position: relative');
    const lifted = rule('.cal-it-open');
    expect(lifted).toContain('position: relative');
    expect(lifted).toMatch(/z-index: [1-9]/);
    // a ring that moved the button's box would shrink the hit area to the number while focused
    expect(rule('.cal-day:focus-visible')).not.toContain('position');
  });
});
