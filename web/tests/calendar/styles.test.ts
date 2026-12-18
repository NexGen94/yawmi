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
