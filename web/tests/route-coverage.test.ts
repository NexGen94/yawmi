import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ROUTE_EXCLUSIONS } from '../e2e/route-exclusions';

// W18 (release gate): every `<Route path>` of the app is in the end-to-end sweep or is excluded
// with a written reason. A page nobody visits in the suite is a page nobody checked for contrast,
// scroll, targets or keyboard. The sweep is `CASES` of e2e/sweep.ts (V3-11: moved there from pages.spec.ts,
// which imports it), plus the pages that have a test of their own in pages.spec.ts, marked with a
// `// route: <path>` comment right above the test. V3-11: the matrix (e2e/matrix-*.spec.ts) runs `CASES` at 390 and 1440 in
// both schemes, and every standalone page of pages.spec.ts has a standalone test there too.

const web = resolve(import.meta.dirname, '..');
const app = readFileSync(join(web, 'src', 'app.tsx'), 'utf8');
const sweep = readFileSync(join(web, 'e2e', 'sweep.ts'), 'utf8');
const pagesSpec = readFileSync(join(web, 'e2e', 'pages.spec.ts'), 'utf8');
/** The matrix is split in files (e2e/matrix-*.spec.ts, e2e/matrix.ts): they are read as one. */
const matrixFiles = readdirSync(join(web, 'e2e')).filter((name) => /^matrix-[\w-]+\.spec\.ts$/.test(name));
const matrixSpec = matrixFiles.map((name) => readFileSync(join(web, 'e2e', name), 'utf8')).join('\n');

/** `/habits/:code` and `/day` as written in `<Route path="…">` (the default route has no path). */
function appRoutes(): string[] {
  return [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1] as string);
}

/** The paths of `CASES`: `path: '/x'`, `path: \`/x/${habit}\``, and `path: (habit) => \`/x/${habit}\``.
 *  A query string is cut off and a `${…}` becomes a wildcard segment. */
function sweptPaths(): string[] {
  const block = /const CASES[^=]*=\s*\[([\s\S]*?)\n\];/.exec(sweep)?.[1] ?? '';
  const found: string[] = [];
  for (const m of block.matchAll(/path:\s*(?:\([^)]*\)\s*=>\s*)?(['`])((?:(?!\1).)*)\1/g)) {
    found.push(clean(m[2] as string));
  }
  return found;
}

/** The pages that have a test of their own in the spec: `// route: /pair` above the test. */
function standalonePaths(spec: string = pagesSpec): string[] {
  return [...spec.matchAll(/^\/\/ route: (\S+)\s*$/gm)].map((m) => clean(m[1] as string));
}

function clean(path: string): string {
  return (path.split('?')[0] as string).replace(/\$\{[^}]*\}/g, '*');
}

/** `pattern` as the router writes it (`:code`) against a concrete or wildcard path. */
function matches(pattern: string, path: string): boolean {
  const a = pattern.split('/');
  const b = path.split('/');
  if (a.length !== b.length) return false;
  return a.every((part, i) => part.startsWith(':') || b[i] === '*' || part === b[i]);
}

describe('route coverage of the end-to-end suite', () => {
  it('reads the routes, the sweep and the standalone tests (the parser is not silently empty)', () => {
    expect(appRoutes().length).toBeGreaterThan(20);
    expect(sweptPaths().length).toBeGreaterThan(20);
    expect(standalonePaths()).toContain('/pair');
  });

  it('puts every route in the sweep, in a standalone test, or in the exclusions', () => {
    const covered = [...sweptPaths(), ...standalonePaths(), ...ROUTE_EXCLUSIONS.map((e) => e.path)];
    const missing = appRoutes().filter((route) => !covered.some((path) => matches(route, path)));
    expect(missing, 'routes in no case and in no exclusion').toEqual([]);
  });

  it('gives every exclusion a reason and a path that is a route', () => {
    const routes = appRoutes();
    for (const { path, reason } of ROUTE_EXCLUSIONS) {
      expect(reason.trim().length, `the reason of ${path}`).toBeGreaterThan(20);
      expect(
        routes.some((route) => matches(route, path)),
        `${path} is not a route of the app`,
      ).toBe(true);
    }
  });

  it('runs CASES in the matrix and gives every standalone page of the sweep a standalone matrix test (V3-11)', () => {
    expect(matrixFiles.length, 'the files of the matrix').toBeGreaterThanOrEqual(4);
    expect(matrixSpec).toMatch(/import \{[^}]*\bCASES\b[^}]*\} from '\.\/sweep'/);
    expect(matrixSpec).toMatch(/for \(const c of \[\.\.\.CASES/);
    const inMatrix = standalonePaths(matrixSpec);
    const missing = standalonePaths().filter((path) => !inMatrix.includes(path));
    expect(missing, 'standalone pages of pages.spec.ts with no matrix test').toEqual([]);
  });

  it('does not exclude a route that the sweep already visits', () => {
    const visited = [...sweptPaths(), ...standalonePaths()];
    for (const { path } of ROUTE_EXCLUSIONS) {
      expect(
        visited.some((p) => matches(path, p) || matches(p, path)),
        `${path} is excluded and covered`,
      ).toBe(false);
    }
  });
});
