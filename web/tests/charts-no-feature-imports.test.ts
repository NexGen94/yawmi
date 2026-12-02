import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// The shared Heatmap takes what it draws as props and its words from lib/format: it must not reach into the
// habits folder (the habit pages import the chart, so the other way would be a cycle in the making).
describe('the shared Heatmap depends on no feature folder', () => {
  it('imports nothing from habits or pages, and still names a day with its Hijri date', () => {
    const source = readFileSync(join(import.meta.dirname, '../src/charts/Heatmap.tsx'), 'utf8');
    const features = [...source.matchAll(/from '(\.\.\/[^']+)'/g)].map((m) => m[1] ?? '').filter((path) => /^\.\.\/(habits|pages)\b/.test(path));
    expect(features).toEqual([]);
    expect(source).toContain('fmt.hijri');
  });
});
