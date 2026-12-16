import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(import.meta.dirname, '../../src/styles/layout.css'), 'utf8');

// Source-text checks: the sentence under the top bar (V3-02 review) is for the rail only. The full side panel says
// the same sentence in its own foot, so under it the strip would repeat it.
describe('the offline strip under the top bar', () => {
  it('is hidden by default and shown only while the side panel is a rail', () => {
    const base = /\.offline-strip\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(base).toMatch(/display:\s*none/);
    expect(css).toMatch(/\.shell:has\(>\s*\.sidebar\[data-rail\]\)\s*\.offline-strip\s*\{\s*display:\s*block;?\s*\}/);
  });
});
