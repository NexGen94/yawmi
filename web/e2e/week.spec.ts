import { expectNoSeriousA11y } from './a11y';
import { pairFreshUser } from './account';
import { clockStartInsideDay, expect, riyadhDay, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';
import type { Page } from '@playwright/test';

// «هذا الأسبوع» (/week, D-158 م3) for a brand-new person: the seven days, a task added on a chosen day
// shown under that day, the week stepped back and forth by the keyboard, and at 390 and 1440, in both
// themes, nothing scrolls sideways in `main` and axe finds nothing.
//
// The week is pinned by `?start=` to one long gone, so what is drawn does not follow the machine clock.
// Where the week of today matters, the page's clock is pinned inside one Riyadh day (clockStartInsideDay)
// and the expected Sunday is computed from it.

const START = '2026-01-04'; // a Sunday (the week start of a new person)
const NEXT = '2026-01-11';
const PREV = '2025-12-28';

/** The Sunday that starts the week of `day` (a new person's week starts on Sunday). */
function sundayOf(day: string): string {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - at.getUTCDay());
  return at.toISOString().slice(0, 10);
}

/** The page's clock pinned inside one Riyadh day, before the page loads; returns that day. */
async function pinClock(page: Page): Promise<string> {
  const start = clockStartInsideDay();
  await page.clock.install({ time: start });
  return riyadhDay(start);
}

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: 'هذا الأسبوع' });
const days = (page: Page) => page.getByRole('list', { name: 'أيام الأسبوع' }).getByRole('listitem');
const tasks = (page: Page) => page.getByRole('region', { name: 'مهام الأسبوع' });

async function openWeek(page: Page, start: string): Promise<void> {
  await page.goto(`/week?start=${start}`);
  await expect(heading(page)).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await expect(days(page)).toHaveCount(7);
}

async function expectMainFits(page: Page, label: string): Promise<void> {
  const { scrollWidth, clientWidth } = await page
    .locator('main')
    .evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  expect(scrollWidth, `main is wider than itself at ${label}`).toBeLessThanOrEqual(clientWidth);
  await expectNoHorizontalScroll(page);
}

test('a new person: a task added on Wednesday shows under Wednesday, and the week fits at 390 and 1440 in both themes', async ({ page, request }) => {
  await pairFreshUser(page, request);
  await openWeek(page, START);
  await expect(days(page).first()).toHaveAttribute('data-day', START);
  await expect(page.getByText('لا مهام لهذا الأسبوع بعد.')).toBeVisible();
  await expect(page.getByText('لا عادات مجدولة في هذا الأسبوع.')).toBeVisible();
  await expect(page.getByText('لا أهداف جارية.')).toBeVisible();

  // the add starts on the week's first day (today is not in it); Wednesday is chosen instead
  const card = tasks(page);
  await card.getByRole('radio', { name: /^الأربعاء/ }).click();
  await card.getByLabel('مهمة جديدة لهذا الأسبوع').fill('زيارة الأهل');
  await card.getByRole('button', { name: 'إضافة' }).click();
  const wednesday = card.locator('section').filter({ has: page.getByRole('heading', { level: 3, name: /^الأربعاء/ }) });
  await expect(wednesday.getByRole('link', { name: 'زيارة الأهل' })).toBeVisible();
  await expect(days(page).nth(3)).toContainText('المهام 0 من 1');
  // a second one on the first day, for the pictures
  await card.getByRole('radio', { name: /^الأحد/ }).click();
  await card.getByLabel('مهمة جديدة لهذا الأسبوع').fill('ترتيب المكتب');
  await card.getByRole('button', { name: 'إضافة' }).click();
  await expect(card.getByRole('link', { name: 'ترتيب المكتب' })).toBeVisible();

  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await openWeek(page, START);
      await expect(tasks(page).getByRole('link', { name: 'زيارة الأهل' })).toBeVisible({ timeout: SYNC_TIMEOUT });
      await expectMainFits(page, `${width} ${scheme}`);
      await expectTargets44(page);
      await expectNoSeriousA11y(page);
      await shot(page, `week-${width}-${scheme}`);
    }
  }
});

test('a new habit fills the habit × day grid of the week of today, which fits at 390 and 1440 in both themes', async ({ page, request }) => {
  const today = await pinClock(page);
  await pairFreshUser(page, request);
  // the habit begins today, so it is in the week of today (whatever day the machine says that is)
  await page.goto('/habits/new?template=screens');
  await expect(page.getByLabel('العنوان')).toHaveValue('إطفاء الشاشات قبل النوم', { timeout: SYNC_TIMEOUT });
  await page.getByRole('button', { name: 'حفظ العادة' }).click();
  await expect(page).toHaveURL(/\/habits\/[^/]+$/);

  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/week');
      await expect(heading(page)).toBeVisible({ timeout: SYNC_TIMEOUT });
      const grid = page.getByRole('table', { name: 'العادات في أيام الأسبوع' });
      const row = grid.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'إطفاء الشاشات قبل النوم' }) });
      // seven days, then the habit's figure for the week (V3-06, «المنجز من الهدف»)
      await expect(row.getByRole('cell')).toHaveCount(8, { timeout: SYNC_TIMEOUT });
      await expect(page.locator('main .skeleton')).toHaveCount(0);
      const strip = page.getByRole('list', { name: 'أيام الأسبوع' });
      await expect(strip.getByRole('listitem').first()).toHaveAttribute('data-day', sundayOf(today));
      const todayItem = strip.locator('[aria-current="date"]');
      await expect(todayItem).toHaveAttribute('data-day', today);
      // V3-06 (plan 3.3, acceptance 1): the seven days are one row of seven equal columns at every width,
      // with no second line at 1440 and no sideways overflow at 390; today is in view without a scroll
      const tops = await strip.getByRole('listitem').evaluateAll((items) => items.map((li) => Math.round(li.getBoundingClientRect().top)));
      expect(new Set(tops).size, `the seven days on one line at ${width}`).toBe(1);
      expect(await strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `no overflow at ${width}`).toBe(true);
      await expect(todayItem).toBeInViewport();
      await expectMainFits(page, `habits ${width} ${scheme}`);
      await expectNoSeriousA11y(page);
      await shot(page, `week-habits-${width}-${scheme}`);
    }
  }
});

test('the week steps back and forth by the keyboard, and «هذا الأسبوع» goes back to the week of today', async ({ page, request }) => {
  const today = await pinClock(page);
  await pairFreshUser(page, request);
  await openWeek(page, START);
  const nav = page.getByRole('group', { name: 'التنقل بين الأسابيع' });

  await nav.getByRole('button', { name: 'الأسبوع التالي' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/week\\?start=${NEXT}$`));
  await expect(days(page).first()).toHaveAttribute('data-day', NEXT);

  // Shift+Tab from «next» reaches «previous» (the period between them is text, not a stop)
  await page.keyboard.press('Shift+Tab');
  await expect(nav.getByRole('button', { name: 'الأسبوع السابق' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/week\\?start=${PREV}$`));
  await expect(days(page).first()).toHaveAttribute('data-day', PREV);

  await nav.getByRole('button', { name: 'هذا الأسبوع' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/week$/);
  await expect(days(page).first()).toHaveAttribute('data-day', sundayOf(today));
  await expect(page.getByRole('list', { name: 'أيام الأسبوع' }).locator('[aria-current="date"]')).toHaveAttribute('data-day', today);
  await expect(nav.getByRole('button', { name: 'هذا الأسبوع' })).toHaveCount(0);
});

test('«هذا الأسبوع» in the side panel opens the week from another page (no G then W since D-171)', async ({ page, request }) => {
  const today = await pinClock(page);
  await pairFreshUser(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.keyboard.press('g');
  await page.keyboard.press('w');
  await expect(page).not.toHaveURL(/\/week$/);
  await page.getByRole('complementary', { name: 'الشريط الجانبي' }).getByRole('link', { name: 'هذا الأسبوع' }).click();
  await expect(page).toHaveURL(/\/week$/);
  await expect(heading(page)).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(days(page).first()).toHaveAttribute('data-day', sundayOf(today));
});
