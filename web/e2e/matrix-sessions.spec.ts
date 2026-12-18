import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { CELLS, cellName, enterCell, inspectCell, keysPass, motionPass } from './matrix';
import { expectNoGlobalShortcut } from './probes';
import { settle } from './sweep';

// The matrix (e2e/matrix.ts) on the sessions, which have an address but are reached by their start button (a
// cold visit goes back to the start page): one test per session and cell, then the pass of the keys and the pass
// of reduced motion, one test each.

test.describe.configure({ mode: 'parallel' });

// The meditation session. Its three views: the settle, the minutes running, the question. Nothing is written: the
// session is left on the question, and the browser is closed with it.
// route: /meditate/session
async function startMeditation(page: Page): Promise<void> {
  await page.goto('/meditate');
  await settle(page, 'التأمل');
  await page.getByRole('button', { name: 'بدء التأمل' }).click();
  await expect(page.getByText(/تبدأ الجلسة بعد/)).toBeVisible();
}

for (const cell of CELLS) {
  test(`meditate-session: the settle, the minutes and the question ${cellName(cell)}`, async ({ paired: page }) => {
    await page.clock.install();
    await enterCell(page, cell);
    await startMeditation(page);
    await inspectCell(page, cell);
    await page.clock.fastForward(10_000);
    await expect(page.getByRole('timer')).toBeVisible();
    await inspectCell(page, cell);
    await expectNoGlobalShortcut(page);
    await page.clock.fastForward(60_000);
    await page.getByRole('button', { name: 'إنهاء' }).click();
    await expect(page.getByText('كيف كان الذهن في هذه الجلسة؟')).toBeVisible();
    await inspectCell(page, cell);
  });
}

test('meditate-session: the settle and the minutes still under reduced motion', async ({ paired: page }) => {
  await page.clock.install();
  await motionPass(page, () => startMeditation(page));
  await page.clock.fastForward(10_000);
  await expect(page.getByRole('timer')).toBeVisible();
  await motionPass(page, async () => {});
});

// The focus and the breathing sessions have their own routes (V3-09, D-171 #15), reached by «بدء» on the start
// page. Each test starts one and ends it as pages.spec.ts does: the focus is discarded (no record), and the
// breath, which has run more than a second by then, has its question skipped.
// route: /focus/session
// route: /breath/session
const SESSIONS = [
  {
    slug: 'focus-session',
    start: '/focus',
    heading: 'التركيز',
    running: (page: Page) => expect(page.getByRole('timer')).toBeVisible(),
    end: async (page: Page) => {
      await page.getByRole('button', { name: 'إنهاء', exact: true }).click();
      await page.getByRole('button', { name: 'تجاهل الجلسة' }).click();
      await expect(page).toHaveURL(/\/focus$/, { timeout: 15_000 });
    },
  },
  {
    slug: 'breath-session',
    start: '/breath',
    heading: 'التنفّس',
    running: (page: Page) => expect(page.getByRole('img', { name: /فقاعة التنفّس/ })).toBeVisible(),
    end: async (page: Page) => {
      // a time left that is not a whole minute: more than a second has run, so ending it asks the question
      await expect(page.getByText(/^المتبقي \d+:(?!00)\d\d$/)).toBeVisible();
      await page.getByRole('button', { name: 'إنهاء', exact: true }).click();
      await expect(page.getByRole('group', { name: 'الشعور بعد الجلسة' })).toBeVisible();
      await page.getByRole('button', { name: 'تجاوز' }).click();
      await expect(page).toHaveURL(/\/breath$/);
    },
  },
] as const;

for (const { slug, start, heading, running, end } of SESSIONS) {
  const opener = (page: Page) => async (): Promise<void> => {
    await page.goto(start);
    await settle(page, heading);
    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${start}/session$`));
    await running(page);
  };
  for (const cell of CELLS) {
    test(`${slug}: running ${cellName(cell)}`, async ({ paired: page }) => {
      await enterCell(page, cell);
      await opener(page)();
      try {
        await inspectCell(page, cell);
      } finally {
        await end(page);
      }
    });
  }
  test(`${slug}: no key is a shortcut at 390 and 1440`, async ({ paired: page }) => {
    await keysPass(page, opener(page), () => end(page));
  });
  test(`${slug}: still under reduced motion`, async ({ paired: page }) => {
    await motionPass(page, opener(page), () => end(page));
  });
}
