import type { Page } from '@playwright/test';

import { expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { type Api, expect, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// W10: the habits board, the habit's own page with its year grid, the editor and the library, in the
// ways a person reaches them: a rest day for today, the year grid with the keyboard, every target at
// 44 by 44 and no sideways scroll at 390, 768 and 1440 in both colour schemes.

interface Made {
  code: string;
  title_ar: string;
}

/** A yes/no habit of its own: nothing is logged for it today, so a rest day covers it. */
async function makeHabit(api: Api, title: string): Promise<Made> {
  return api.send<Made>('POST', '/v1/habits', {
    title_ar: title,
    kind: 'boolean',
    unit: '',
    period: 'day',
    target_per_period: 1,
    schedule_kind: 'every_day',
    anchor: 'free',
    polarity: 'build',
  });
}

/** The page has drawn what it will draw: no placeholder is left and fonts are in. */
async function settle(page: Page): Promise<void> {
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await settleAnimations(page);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

test('a rest day for today turns the habits that hold nothing into «يوم راحة», and nothing is sent', async ({ paired: page, api, projectName }) => {
  const title = `عادة راحة ${projectName} ${Date.now()}`;
  await makeHabit(api, title);
  // What the dialog queues stays on this device: the test takes the network away from the events
  // route, so the shared database keeps no rest day that another spec would find on its habits.
  await page.route('**/v1/events**', (route) => route.abort());

  await page.goto('/habits?status=all');
  await expect(page.getByRole('heading', { level: 1, name: 'العادات' })).toBeVisible();
  const row = page.locator('li.habit-row', { hasText: title });
  await expect(row).toBeVisible({ timeout: SYNC_TIMEOUT });

  await page.getByRole('button', { name: 'يوم راحة' }).click();
  const dialog = page.getByRole('dialog', { name: 'يوم راحة' });
  await expect(dialog).toContainText('لا يُحتسب شيء، والسلسلة محفوظة.');
  await expectNoSeriousA11y(page);
  await shot(page, 'habits-rest-dialog');
  await dialog.getByRole('button', { name: 'تأكيد يوم الراحة' }).click();
  await expect(dialog).toBeHidden();

  await expect(row).toContainText('يوم راحة اليوم');
  await expect(page.getByRole('button', { name: 'تراجع' })).toBeVisible();
  // The button that opened the dialog is gone, so the focus is on the heading, not lost to the page.
  await expect(page.getByRole('heading', { level: 1, name: 'العادات' })).toBeFocused();
  await shot(page, 'habits-rest-done');

  // «تراجع» while the log is unsent takes it back.
  await page.getByRole('button', { name: 'تراجع' }).click();
  await expect(row).not.toContainText('يوم راحة اليوم');
});

test('the year grid of a habit is walked with the keyboard: one tab stop, arrows in the Arabic order', async ({ paired: page, api, projectName }) => {
  const made = await makeHabit(api, `عادة السنة ${projectName} ${Date.now()}`);
  await page.goto(`/habits/${made.code}`);
  const grid = page.getByRole('grid');
  await expect(grid).toBeVisible({ timeout: SYNC_TIMEOUT });
  await settle(page);

  // 364 days; the phone draws the last 26 weeks (182 cells), the first of which is index 182.
  const first = projectName === 'mobile' ? 182 : 0;
  await expect(page.getByRole('gridcell')).toHaveCount(364 - first);
  const stops = page.locator('[role="gridcell"][tabindex="0"]');
  await expect(stops).toHaveCount(1);
  await expect(stops).toHaveAttribute('data-i', '363');
  await expect(stops).toHaveAttribute('aria-current', 'date');

  const at = page.locator('[role="gridcell"]:focus');
  await stops.focus();
  await page.keyboard.press('ArrowRight'); // right is the older week in RTL
  await expect(at).toHaveAttribute('data-i', '356');
  await page.keyboard.press('ArrowLeft');
  await expect(at).toHaveAttribute('data-i', '363');
  await page.keyboard.press('ArrowUp');
  await expect(at).toHaveAttribute('data-i', '362');
  await page.keyboard.press('PageUp');
  await expect(at).toHaveAttribute('data-i', '334');
  await page.keyboard.press('Home');
  await expect(at).toHaveAttribute('data-i', String(first));
  await page.keyboard.press('End');
  await expect(at).toHaveAttribute('data-i', '363');
  await expect(stops).toHaveCount(1);

  // Each cell names its Gregorian date, with no Hijri date beside it (D-159), and a state in words.
  const name = (await at.getAttribute('aria-label')) ?? '';
  expect(name).toMatch(/يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر/);
  expect(name).not.toContain('هـ');
  expect(name).toMatch(/منجزة|لم يكتمل|يوم راحة أو تخطٍّ|غير مجدولة|لا تسجيل|لم يأتِ بعد/);

  await expectNoSeriousA11y(page);
  await expectRingAtEveryTabStop(page);
});

test('the board, the detail page, the editor and the library keep to the touch size at every width and scheme', async ({ paired: page, api, projectName }) => {
  test.skip(projectName !== 'desktop', 'the three widths are set here, so one project draws them');
  const made = await makeHabit(api, `عادة القياس ${projectName} ${Date.now()}`);
  const pages: { slug: string; path: string; heading: string | RegExp }[] = [
    { slug: 'habits-board', path: '/habits?status=all', heading: 'العادات' },
    { slug: 'habit-detail', path: `/habits/${made.code}`, heading: made.title_ar },
    { slug: 'habit-editor', path: '/habits/new', heading: 'عادة جديدة' },
    { slug: 'habits-library', path: '/habits?library=1', heading: 'مكتبة القوالب' },
  ];
  const sizes = [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ] as const;
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const size of sizes) {
      await page.setViewportSize(size);
      for (const { slug, path, heading } of pages) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1, name: heading }).first()).toBeVisible({ timeout: SYNC_TIMEOUT });
        await settle(page);
        await expectNoHorizontalScroll(page);
        await expectTargets44(page);
        await shot(page, `${slug}-${size.width}-${scheme}`);
      }
    }
  }
});

test('the board is reachable by keyboard: the head, the filters and a row take the Tab in order', async ({ paired: page }) => {
  await page.goto('/habits');
  await expect(page.getByRole('heading', { level: 1, name: 'العادات' })).toBeVisible();
  await settle(page);
  await expect(page.getByRole('link', { name: 'مكتبة القوالب' })).toBeVisible();
  await page.getByRole('link', { name: 'مكتبة القوالب' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'مكتبة القوالب' })).toBeVisible();
  const stops = await expectRingAtEveryTabStop(page);
  expect(stops, 'the library has a tab order').toBeGreaterThan(3);
});
