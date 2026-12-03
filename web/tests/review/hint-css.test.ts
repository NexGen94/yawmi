import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// `.review-hint` centres itself (the offline note beside a button). Inside the log's controls and under
// today's date it is a note about what sits above it, so it starts at the same edge (W13 fix round 1).

const css = readFileSync(join(resolve(import.meta.dirname, '..', '..'), 'src', 'pages', 'review', 'review.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const rule = (selector: string): string | undefined => {
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (selectors?.split(',').some((s) => s.trim() === selector)) return body;
  }
  return undefined;
};

describe('the hint under the mood chips and under the date of today', () => {
  it.each(['.review-controls .review-hint', '.review-today-date .review-hint'])('%s starts at the leading edge', (selector) => {
    expect(rule(selector), selector).toMatch(/align-self:\s*flex-start/);
  });
});
