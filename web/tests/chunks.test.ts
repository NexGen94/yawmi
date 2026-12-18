import { resolve } from 'node:path';
import { build } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';

import { SAFETY_TEXT } from '../src/breath/patterns';
import { NOTHING_DUE } from '../src/goals/horizons';
import { PUSH_UNSUPPORTED_MESSAGE } from '../src/push/enable';
import { EMPTY_TEXT } from '../src/tasks/words';
import { ICON_NAMES, ICONS } from '../src/ui/icon-set';
import * as PAGE_SHAPES from '../src/ui/page-icons';

// The modules that only lazy pages share (the dialog, the fields, the switch, the chips, the
// slider, the disclosure) used to be one tiny chunk each: a page that needs five of them fetched
// five files, and any of them could end up beside the first load. They are one named chunk now
// (vite.config.ts), and the first load must never import it (Task 21: +887 B, Task 24).

const webRoot = resolve(import.meta.dirname, '..');
const BS = String.fromCharCode(92);
const norm = (path: string): string => path.split(BS).join('/');

interface Chunk {
  fileName: string;
  isEntry: boolean;
  imports: string[];
  dynamicImports: string[];
  moduleIds: string[];
  code: string;
}

let chunks: Chunk[] = [];

beforeAll(async () => {
  await build({
    root: webRoot,
    configFile: resolve(webRoot, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir: resolve(webRoot, 'node_modules', '.cache', 'chunks-test'), emptyOutDir: true, write: false },
    plugins: [
      {
        name: 'collect-chunks',
        generateBundle(_options: unknown, bundle: Record<string, { type: string } & Partial<Chunk>>) {
          chunks = Object.values(bundle)
            .filter((item) => item.type === 'chunk')
            .map((item) => ({
              fileName: item.fileName as string,
              isEntry: Boolean(item.isEntry),
              imports: item.imports ?? [],
              dynamicImports: item.dynamicImports ?? [],
              moduleIds: (item.moduleIds ?? []).map(norm),
              code: item.code ?? '',
            }));
        },
      },
    ],
  });
}, 120_000);

const LAZY_UI = ['Chips', 'Dialog', 'Disclosure', 'Field', 'Segmented', 'Slider', 'Switch'];

function firstLoad(): Set<string> {
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const seen = new Set<string>();
  const queue = chunks.filter((c) => c.isEntry).map((c) => c.fileName);
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    queue.push(...(byName.get(name)?.imports ?? []));
  }
  return seen;
}

/** What scripts/check-budget.mjs counts: the static imports, and the dynamic ones but a lazy page's or
 *  the error tracker's. */
function budgetLoad(): Set<string> {
  const byName = new Map(chunks.map((c) => [c.fileName, c]));
  const lazy = (name: string): boolean => /^(?:.*\/)?(?:page-|error-tracking-)/.test(name);
  const seen = new Set<string>();
  const queue = chunks.filter((c) => c.isEntry).map((c) => c.fileName);
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const chunk = byName.get(name);
    queue.push(...(chunk?.imports ?? []), ...(chunk?.dynamicImports ?? []).filter((n) => !lazy(n)));
  }
  return seen;
}

describe('the chunk of the modules that only lazy pages share', () => {
  it('holds the seven UI primitives that no first-load module imports, in one file', () => {
    const shared = chunks.filter((c) => /\/lazy-ui-[\w-]+\.js$/.test(`/${c.fileName}`));
    expect(shared, 'a chunk named lazy-ui-<hash>.js').toHaveLength(1);
    for (const name of LAZY_UI) {
      expect(
        shared[0]?.moduleIds.some((id) => id.endsWith(`/src/ui/${name}.tsx`)),
        `${name} is in the lazy-ui chunk`,
      ).toBe(true);
      const alone = chunks.filter((c) => c.moduleIds.some((id) => id.endsWith(`/src/ui/${name}.tsx`)));
      expect(alone.map((c) => c.fileName), `${name} is in one chunk only`).toHaveLength(1);
    }
  });

  it('takes nothing with it from the first load: only the UI primitives themselves are in it', () => {
    const shared = chunks.find((c) => /\/lazy-ui-[\w-]+\.js$/.test(`/${c.fileName}`));
    expect(shared).toBeDefined();
    const sources = (shared?.moduleIds ?? []).filter((id) => id.includes('/src/'));
    expect(sources.every((id) => /\/src\/ui\/(Chips|Dialog|Disclosure|Field|Segmented|Slider|Switch|direction)\.tsx?$/.test(id)), sources.join(', ')).toBe(true);
  });

  it('is not part of the first load', () => {
    const shared = chunks.find((c) => /\/lazy-ui-[\w-]+\.js$/.test(`/${c.fileName}`));
    expect(shared).toBeDefined();
    expect(firstLoad().has(shared?.fileName as string)).toBe(false);
  });
});

// The 80 KB budget: every module the entry imports statically ships in the entry chunk itself. Split
// across shared chunks (the date helpers, the cache, the query layer, the button, ...) the same code
// cost seventeen requests and one gzip dictionary each, about 5 KB more than one file (vite.config.ts).
describe('the first load', () => {
  it('is one chunk: the entry imports no other chunk statically', () => {
    const entries = chunks.filter((c) => c.isEntry);
    expect(entries.map((c) => c.fileName)).toHaveLength(1);
    expect([...firstLoad()]).toEqual(entries.map((c) => c.fileName));
  });

  it('keeps the pages out of the entry chunk: only home is drawn by it', () => {
    const entry = chunks.find((c) => c.isEntry);
    const pages = (entry?.moduleIds ?? []).filter((id) => /\/src\/pages\/(?!home\/)[\w-]+/.test(id));
    expect(pages).toEqual([]);
  });
});

// A module the first load needs carries in the entry every export any lazy page takes from it. So the
// piece the first load uses lives in a small module of its own, and the page-only rest (the copy of a
// page, a flow started from the settings) is left to the lazy chunks.
describe('the page-only code of a shared module', () => {
  it.each([
    ['the push setup of the settings (push/enable.ts)', PUSH_UNSUPPORTED_MESSAGE],
    ['the horizon lines of the goals page (goals/horizons.ts)', NOTHING_DUE],
    ['the empty state of the tasks page (tasks/words.ts)', EMPTY_TEXT],
    ['the safety note of the breath page (breath/patterns.ts)', SAFETY_TEXT],
    ['the instant reader of the goals pages (domain/day-key.ts)', 'instant must be ISO 8601 with Z or an offset'],
  ])('is not in the first load: %s', (_what, text) => {
    const first = budgetLoad();
    const carriers = chunks.filter((c) => first.has(c.fileName) && c.code.includes(text)).map((c) => c.fileName);
    expect(carriers).toEqual([]);
  });
});

// Modules whose every export only lazy pages use, once the first-load part of them moved to a module of its own
// (or to the module the first load already reads). Any first-load chunk that holds one carries page code.
describe('the modules only lazy pages import', () => {
  it.each([
    'src/ui/FavoriteToggle.tsx',
    'src/data/favorites-sync.ts',
    // the sign-in, pairing and sign-out flows; the first load keeps data/session-core.ts (the wipe, the lock's retry)
    'src/data/session.ts',
  ])('are in no chunk of the first load: %s', (module) => {
    const first = budgetLoad();
    const carriers = chunks.filter((c) => first.has(c.fileName) && c.moduleIds.some((id) => id.endsWith(`/${module}`))).map((c) => c.fileName);
    expect(carriers).toEqual([]);
  });
});

// The cold start of a signed-in page (PR 214): the token lives in memory only, so on every load the route guard asks
// the server who is signed in, and the first authed request renews the token (POST /v1/auth/refresh) through the
// refresh cookie. That path must load with the entry, statically: never behind a lazy page, where a reload of `/`
// would draw the saved copies with nobody renewing the session.
describe('the startup session path', () => {
  it.each([
    'src/auth/guard.ts',
    'src/auth/session.ts',
    'src/auth/transition.ts',
    'src/api/auth.ts',
    'src/data/session-core.ts',
    'src/shell/AppShell.tsx',
  ])('is in a chunk the entry imports statically: %s', (module) => {
    const first = firstLoad();
    const carriers = chunks.filter((c) => first.has(c.fileName) && c.moduleIds.some((id) => id.endsWith(`/${module}`)));
    expect(carriers.map((c) => c.fileName)).not.toEqual([]);
  });

  it('sends the refresh and asks who is signed in from the entry', () => {
    const first = firstLoad();
    const code = chunks.filter((c) => first.has(c.fileName)).map((c) => c.code).join('\n');
    expect(code).toContain('/v1/auth/refresh');
    expect(code).toContain('/v1/me');
  });
});

// The icons that only lazy pages (and the lazy cards of the home page) draw live in ui/page-icons.ts: a shape in
// ui/icons.ts ships in the entry for every page that imports it, the first screen's or not.
const PAGE_ICONS = [
  'max', 'send', 'min', 'x', 'book', 'info', 'moon', 'sunrise', 'circle', 'square', 'face1', 'face2', 'face3',
  'face4', 'face5', 'award', 'lock', 'shield', 'back', 'grip', 'monitor', 'quote',
] as const;

describe('the icons that only lazy pages draw', () => {
  it('are the shapes of ui/page-icons.ts', () => {
    expect(Object.keys(PAGE_SHAPES).sort()).toEqual([...PAGE_ICONS].sort());
  });

  it('are not in the first load', () => {
    const firstShapes = new Set(
      ICON_NAMES.filter((n) => !(PAGE_ICONS as readonly string[]).includes(n)).flatMap((n) => ICONS[n].map(([, a]) => String(a.d ?? ''))),
    );
    const marks = PAGE_ICONS.flatMap((n) => ICONS[n].map(([, a]) => String(a.d ?? ''))).filter((d) => d.length > 12 && !firstShapes.has(d));
    expect(marks.length).toBeGreaterThan(15);
    const first = budgetLoad();
    const code = chunks.filter((c) => first.has(c.fileName)).map((c) => c.code).join('\n');
    expect(marks.filter((d) => code.includes(d))).toEqual([]);
  });
});

// Issue #66: the Supabase client is loaded on demand, by the sign-in pages only. It must never be
// part of what index.html loads first (the 80 KB budget), and it must exist as a chunk of its own.
describe('the Supabase client', () => {
  const holdsAuthJs = (c: Chunk): boolean => c.moduleIds.some((id) => id.includes('/node_modules/@supabase/auth-js/'));

  it('is in a lazy chunk', () => {
    expect(chunks.filter(holdsAuthJs).length).toBeGreaterThan(0);
  });

  it('is in no chunk of the first load', () => {
    const first = firstLoad();
    const leaked = chunks.filter((c) => first.has(c.fileName) && holdsAuthJs(c)).map((c) => c.fileName);
    expect(leaked).toEqual([]);
  });

  it('is not bundled with a page: the pages import auth/client.ts, which imports it dynamically', () => {
    const pages = chunks.filter((c) => /(^|\/)page-/.test(c.fileName));
    expect(pages.filter(holdsAuthJs).map((c) => c.fileName)).toEqual([]);
  });
});

// W17: the CAPTCHA provider's loader belongs to the sign-in page alone. It must never be part of what
// index.html loads first (the 80 KB budget), and it must exist as code of a lazy chunk (captcha_not_in_first_load).
describe('the CAPTCHA loader', () => {
  const holdsLoader = (c: Chunk): boolean => c.moduleIds.some((id) => id.endsWith('/src/auth/captcha.ts'));

  it('is in a lazy chunk', () => {
    expect(chunks.filter(holdsLoader).length).toBeGreaterThan(0);
  });

  it('is in no chunk of the first load', () => {
    const first = firstLoad();
    expect(chunks.filter((c) => first.has(c.fileName) && holdsLoader(c)).map((c) => c.fileName)).toEqual([]);
  });
});
