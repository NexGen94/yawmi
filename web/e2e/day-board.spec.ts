import { expectNoSeriousA11y } from './a11y';
import { expect, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';
import type { Page } from '@playwright/test';

// «اليوم» (V3-05, D-171 #11): /day is the board and stays on /day, and the four pages of the day fill the
// page: at 1440 and 1920 nothing is left empty on the side of `main` (acceptance 2 of V3-05). The gap is
// measured, not looked at: the outer edge of the widest block of `main` meets the inner edge of `main`.

const ROUTES: readonly { path: string; heading: string }[] = [
  { path: '/day', heading: 'اليوم' },
  { path: '/day/morning', heading: 'يومية الصباح' },
  { path: '/day/evening', heading: 'يومية المساء' },
  { path: '/day/log', heading: 'الحماس والامتنان' },
];

/** The empty band between `main`'s inner edges and the blocks inside it, on the left and on the right. */
async function sideGaps(page: Page): Promise<{ left: number; right: number }> {
  return page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    const box = main.getBoundingClientRect();
    const style = getComputedStyle(main);
    const inner = { left: box.left + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.paddingRight) };
    const blocks = [...main.children].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).position !== 'fixed';
    });
    const left = Math.min(...blocks.map((el) => el.getBoundingClientRect().left));
    const right = Math.max(...blocks.map((el) => el.getBoundingClientRect().right));
    return { left: Math.round(left - inner.left), right: Math.round(inner.right - right) };
  });
}

test('/day draws the board and stays on /day', async ({ paired: page }) => {
  await page.goto('/day');
  await expect(page.getByRole('heading', { level: 1, name: 'اليوم' })).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(page.getByRole('region', { name: /^مهام اليوم/ }).first()).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(page.getByRole('region', { name: 'خط اليوم' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/day$/);
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
});

for (const width of [1440, 1920]) {
  for (const { path, heading } of ROUTES) {
    test(`${path} at ${width}: no empty band on either side of main`, async ({ paired: page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'one wide project is enough for a measure of widths');
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: SYNC_TIMEOUT });
      await expect(page.locator('main .skeleton, main [aria-busy="true"]')).toHaveCount(0, { timeout: SYNC_TIMEOUT });
      const gaps = await sideGaps(page);
      expect(gaps.left, `left band of ${path} at ${width}`).toBeLessThanOrEqual(1);
      expect(gaps.right, `right band of ${path} at ${width}`).toBeLessThanOrEqual(1);
      await shot(page, `v3-05${path.replaceAll('/', '-')}-${width}`);
    });
  }
}
