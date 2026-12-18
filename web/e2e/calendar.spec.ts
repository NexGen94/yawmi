import type { Locator, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { seededDay } from './seeded-day';

// The calendar page against the real test server. Every address names its day, so nothing here depends
// on the date the suite runs on. 2026-11-11 is a Wednesday; the person's week starts on Sunday here.

const cell = (page: Page, day: string): Locator => page.locator(`[role="cell"][data-day="${day}"]`);
/** The day's own button (V3-06 review round 2): the Tab stop of the day, pressed with Enter or Space. */
const dayButton = (page: Page, day: string): Locator => page.locator(`button.cal-day[data-day="${day}"]`);

async function open(page: Page, search: string): Promise<void> {
  await page.goto(`/calendar${search}`);
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
}

const focusedDay = (page: Page): Promise<string | null> => page.evaluate(() => document.activeElement?.getAttribute('data-day') ?? null);

// D-171 and the V3-06 review: no keys of its own. The calendar is a table (round 2): every day is a button
// and every appointment line a button, each a Tab stop; Enter and Space select a day or open an
// appointment; the arrows, Home, End and the page keys do nothing.
test('every_day_is_a_tab_stop_and_the_arrows_do_nothing', async ({ paired: page }) => {
  await open(page, '?view=week&day=2026-11-11');
  await dayButton(page, '2026-11-11').focus();
  expect(await page.locator('button.cal-day').count()).toBe(7);

  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'Home', 'End', 'PageDown', 'PageUp']) {
    await page.keyboard.press(key);
    expect(await focusedDay(page), key).toBe('2026-11-11');
  }
  await expect(page).toHaveURL(/day=2026-11-11/);

  // Tab goes on through the day's appointment lines (if it has any) to the next day
  for (let i = 0; i < 4 && (await focusedDay(page)) !== '2026-11-12'; i += 1) await page.keyboard.press('Tab');
  await expect.poll(() => focusedDay(page)).toBe('2026-11-12');
});

test('enter_selects_and_keeps_focus', async ({ paired: page }) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '?view=month&day=2026-11-11');
    // focus a cell that is not the selected one: the keyboard has not moved the selection yet
    await dayButton(page, '2026-11-13').focus();
    await page.keyboard.press('Enter');
    const panel = page.locator('.cal-panel');
    await expect(panel.getByRole('heading', { level: 2 })).toContainText('13 نوفمبر');
    await expect(page.locator('.cal-sel')).toContainText('13 نوفمبر');
    expect(await focusedDay(page)).toBe('2026-11-13');

    const grid = (await page.getByRole('table').boundingBox())!;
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

test('the three views are in the address, and the dates are Gregorian alone with no Hijri switch (D-159)', async ({ paired: page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/calendar?view=agenda&day=2026-11-11');
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  // the 14 day sections (the period above them is a heading too)
  await expect(page.locator('.cal-ag').getByRole('heading', { level: 2 })).toHaveCount(14);
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('هـ');
  await page.getByRole('radio', { name: 'أسبوع', exact: true }).click();
  await expect(page).toHaveURL(/view=week/);
  await expect(page.getByRole('group', { name: 'التنقل في التقويم' })).toContainText('نوفمبر');
  await expect(page.getByRole('group', { name: 'التنقل في التقويم' })).not.toContainText('هـ');
  await expect(page.getByRole('switch', { name: /الهجري/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('هـ');
  await expect(page.getByRole('switch', { name: /الهجري/ })).toHaveCount(0);
});

// The sweeps (pages.spec, a11y.spec) look at the day the seed fills: this proves they are not looking at an
// empty calendar, so the axe, 44px and no-scroll checks reach the rows, their links and the marks.
test('the seeded day shows its items in the panel, the week, the month and the agenda', async ({ paired: page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const day = seededDay();

  await open(page, `?view=week&day=${day}`);
  const panel = page.locator('.cal-panel');
  await expect(panel.getByRole('link', { name: /المحطة التجريبية الثانية/ })).toBeVisible();
  await expect(dayButton(page, day)).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, day).locator('.cal-name')).not.toContainText('لا شيء');

  await open(page, `?view=month&day=${day}`);
  await expect(panel.getByRole('link', { name: /المحطة التجريبية الثانية/ })).toBeVisible();

  await page.goto(`/calendar?view=agenda&day=${day}`);
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /المحطة التجريبية الثانية/ })).toBeVisible();
  // the habits of the suite begin on the server's today, which the 14 days from five days before reach: one row,
  // counted («4 عادات مجدولة»)
  await expect(page.getByRole('link', { name: /عادات مجدولة/ }).first()).toBeVisible();
});

// W12 fix round 1 (MUST): the calendar is not on the bottom bar, so on a phone the switch of the day tab is
// the way to it, as in the approved mock («اليوم · التقويم», «الرئيسية» stays out of it).
// The walk starts on the calendar and goes to the day and back. V2-P4 (D-158 م3): «هذا الأسبوع» sits between.
test('on a phone the switch of the day tab leads to the calendar, and back', async ({ paired: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '?view=week&day=2026-11-11');
  const section = page.getByRole('navigation', { name: 'أقسام يومي' });
  await expect(section).toBeVisible();
  await expect(section.getByRole('link')).toHaveText(['اليوم', 'هذا الأسبوع', 'التقويم']);
  await expect(section.getByRole('link', { name: 'التقويم' })).toHaveAttribute('aria-current', 'page');
  await expect(section.getByRole('link', { name: 'التقويم' })).toHaveAttribute('href', '/calendar');

  await section.getByRole('link', { name: 'اليوم' }).click();
  // V3-05: «اليوم» is the day board on /day itself (was: a redirect to the morning or the evening)
  await expect(page).toHaveURL(/\/day$/);
  await expect(page.getByRole('heading', { level: 1, name: 'اليوم' })).toBeVisible();
  await expect(section.getByRole('link', { name: 'اليوم' })).toHaveAttribute('aria-current', 'page');
  // the switch is on the day page too, and its last link is the way to the calendar
  await expect(section.getByRole('link')).toHaveText(['اليوم', 'هذا الأسبوع', 'التقويم']);

  await section.getByRole('link', { name: 'التقويم' }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(section.getByRole('link', { name: 'التقويم' })).toHaveAttribute('aria-current', 'page');
});

// W12 fix round 2 (MUST): the way from the day page to the calendar works on the first tap. The calendar's chunk is
// not loaded yet on a fresh load of the day page, and the day page used to send the person back to its own side
// while the new address was still loading.
test('on a phone the first tap on the calendar leaves the day page', async ({ paired: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/day/evening');
  await expect(page.locator('main h1').first()).toBeVisible();
  const section = page.getByRole('navigation', { name: 'أقسام يومي' });

  await section.getByRole('link', { name: 'التقويم' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page).toHaveURL(/\/calendar$/);
});
