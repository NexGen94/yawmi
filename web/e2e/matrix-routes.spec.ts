import type { Page } from '@playwright/test';

import { expect, PROJECT_DATA, type ProjectName, test } from './fixtures';
import { CELLS, cellName, enterCell, inspectCell, keysPass, motionPass } from './matrix';
import { CASES, type PageCase, settle } from './sweep';

// The matrix (e2e/matrix.ts) on every page of the sweep and the pages shown without a session: one test per
// page and cell, then the pass of the keys and the pass of reduced motion, one test each.

test.describe.configure({ mode: 'parallel' });

/** Pages and views that `CASES` does not list: the template library of the habits page. */
const EXTRA: readonly PageCase[] = [{ slug: 'habits-library', path: '/habits?library=1', heading: 'مكتبة القوالب' }];

for (const c of [...CASES, ...EXTRA]) {
  const opener = (page: Page, projectName: ProjectName) => async (): Promise<void> => {
    await page.goto(typeof c.path === 'string' ? c.path : c.path(PROJECT_DATA[projectName].tickCode));
    await settle(page, c.heading);
  };
  for (const cell of CELLS) {
    test(`${c.slug} ${cellName(cell)}`, async ({ paired: page, projectName }) => {
      await enterCell(page, cell);
      await opener(page, projectName)();
      await inspectCell(page, cell);
    });
  }
  test(`${c.slug}: no key is a shortcut at 390 and 1440`, async ({ paired: page, projectName }) => {
    await keysPass(page, opener(page, projectName));
  });
  test(`${c.slug}: still under reduced motion`, async ({ paired: page, projectName }) => {
    await motionPass(page, opener(page, projectName));
  });
}

// The pages shown without a session: a fresh browser, no pairing.
// route: /pair
// route: /login
// route: /login/callback
const NO_SESSION = [
  { route: '/pair', ready: (page: Page) => settle(page, 'الإقران') },
  { route: '/login', ready: (page: Page) => settle(page, 'الدخول') },
  { route: '/login/callback', ready: (page: Page) => expect(page.locator('.login-error')).toBeVisible() },
] as const;

for (const { route, ready } of NO_SESSION) {
  const opener = (page: Page) => async (): Promise<void> => {
    await page.goto(route);
    await ready(page);
  };
  for (const cell of CELLS) {
    test(`${route} (no session) ${cellName(cell)}`, async ({ page }) => {
      await enterCell(page, cell);
      await opener(page)();
      await inspectCell(page, cell);
    });
  }
  test(`${route} (no session): no key is a shortcut at 390 and 1440`, async ({ page }) => {
    await keysPass(page, opener(page));
  });
  test(`${route} (no session): still under reduced motion`, async ({ page }) => {
    await motionPass(page, opener(page));
  });
}
