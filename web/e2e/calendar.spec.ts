import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';

// The calendar page against the real test server. Every address names its day, so nothing here depends
// on the date the suite runs on. 2026-11-11 is a Wednesday; the person's week starts on Sunday here.

const cell = (page: Page, day: string): Locator => page.locator(`[role="gridcell"][data-day="${day}"]`);

async function open(page: Page, search: string): Promise<void> {
  await page.goto(`/calendar${search}`);
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
}

const focusedDay = (page: Page): Promise<string | null> => page.evaluate(() => document.activeElement?.getAttribute('data-day') ?? null);

test('right_arrow_moves_to_previous_day', async ({ paired: page }) => {
  await open(page, '?view=week&day=2026-11-11');
  await cell(page, '2026-11-11').focus();

  // right is the earlier day in a right-to-left row
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => focusedDay(page)).toBe('2026-11-10');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => focusedDay(page)).toBe('2026-11-12');

  // a week down, then the ends of that week (Sunday first)
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => focusedDay(page)).toBe('2026-11-19');
  await page.keyboard.press('Home');
  await expect.poll(() => focusedDay(page)).toBe('2026-11-15');
  await page.keyboard.press('End');
  await expect.poll(() => focusedDay(page)).toBe('2026-11-21');

  // one cell in the tab order: Tab leaves the grid in one stop
  expect(await cell(page, '2026-11-21').getAttribute('tabindex')).toBe('0');
  expect(await page.locator('[role="gridcell"][tabindex="0"]').count()).toBe(1);
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('[role="grid"]') ?? null)).toBeNull();
});

test('PageDown in the month view goes to the next month and keeps a valid day', async ({ paired: page }) => {
  await open(page, '?view=month&day=2026-01-31');
  await cell(page, '2026-01-31').focus();
  await page.keyboard.press('PageDown');
  await expect.poll(() => focusedDay(page)).toBe('2026-02-28');
  await expect(page.getByRole('grid')).toHaveAttribute('data-view', 'month');
  await page.keyboard.press('PageUp');
  await expect.poll(() => focusedDay(page)).toBe('2026-01-28');
});

test('enter_selects_and_keeps_focus', async ({ paired: page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '?view=month&day=2026-11-11');
    // focus a cell that is not the selected one: the keyboard has not moved the selection yet
    await cell(page, '2026-11-13').focus();
    await page.keyboard.press('Enter');
    const panel = page.locator('.cal-panel');
    await expect(panel.getByRole('heading', { level: 2 })).toContainText('13 نوفمبر');
    await expect(page.locator('.cal-sel')).toContainText('13 نوفمبر');
    expect(await focusedDay(page)).toBe('2026-11-13');

    const grid = (await page.getByRole('grid').boundingBox())!;
    const side = (await panel.boundingBox())!;
    if (width === 390) {
      expect(side.y, 'the panel is below the grid at 390').toBeGreaterThanOrEqual(grid.y + grid.height - 1);
    } else {
      const overlapsRows = side.y < grid.y + grid.height && grid.y < side.y + side.height;
      const beside = side.x + side.width <= grid.x + 1 || grid.x + grid.width <= side.x + 1;
      expect(overlapsRows && beside, 'the panel is beside the grid at 1440').toBe(true);
    }
  }
});

test('the three views are in the address and the Hijri date can be turned off and stays off', async ({ paired: page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/calendar?view=agenda&day=2026-11-11');
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(14);
  await expect(page.getByRole('grid')).toHaveCount(0);
  await page.getByRole('radio', { name: 'أسبوع', exact: true }).click();
  await expect(page).toHaveURL(/view=week/);
  await expect(page.getByRole('switch', { name: 'الهجري بجانب الميلادي' })).toBeChecked();
  await expect(page.getByRole('group', { name: 'التنقل في التقويم' })).toContainText('هـ');
  await page.getByRole('switch', { name: 'الهجري بجانب الميلادي' }).click();
  await expect(page.getByRole('group', { name: 'التنقل في التقويم' })).not.toContainText('هـ');
  await page.reload();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'الهجري بجانب الميلادي' })).not.toBeChecked();
});
