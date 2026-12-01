import type { Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { expect, PROJECT_DATA, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// D-106 (W9): the shell and the home page by size. The sizes are set with setViewportSize because the
// config has the 1280 and 390 projects only. The shots (home at 390, 768 and 1440 in both schemes, the
// shortcuts dialog, the quick log, the AI line) are read by the design review and the owner.

type Scheme = 'light' | 'dark';

async function openHome(page: Page, width: number, scheme: Scheme = 'light'): Promise<void> {
  await page.setViewportSize({ width, height: width >= 1200 ? 900 : 844 });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

test('home: no horizontal scroll at 320, 390, 768 and 1440', async ({ paired: page }) => {
  for (const width of [320, 390, 768, 1440]) {
    await openHome(page, width);
    await expectNoHorizontalScroll(page);
  }
});

test('home: one navigation, no serious axe violation, targets of 44px, at 390, 768 and 1440 in both schemes', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the sizes');
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 768, 1440]) {
      await openHome(page, width, scheme);
      await expect(page.getByRole('navigation', { name: 'التنقل الرئيسي' })).toHaveCount(1);
      await expectNoSeriousA11y(page);
      await expectTargets44(page);
      await shot(page, `home-${width}-${scheme}`);
    }
  }
});

// One primary button, or none once the day is closed (the e2e day may already be).
test('home: never more than one primary button', async ({ paired: page }) => {
  await openHome(page, 1440);
  expect(await page.locator('main .btn-primary').count()).toBeLessThanOrEqual(1);
});

test('shortcuts dialog: shot at 1440 in both schemes', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shot');
  for (const scheme of ['light', 'dark'] as const) {
    await openHome(page, 1440, scheme);
    await page.keyboard.press('Shift+Slash');
    const dialog = page.getByRole('dialog', { name: 'الاختصارات' });
    await expect(dialog).toBeVisible();
    await expectNoSeriousA11y(page);
    await shot(page, `shortcuts-dialog-1440-${scheme}`);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('quick log: the panel at 1440 and the sheet at 390, shots and Escape', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 1440);
  const open = page.getByRole('button', { name: /تسجيل عادة/ });
  await open.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'تسجيل عادة' });
  await expect(panel).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'quick-log-1440');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(open).toBeFocused();

  await openHome(page, 390);
  const plus = page.getByRole('button', { name: 'تسجيل سريع' });
  await plus.click();
  const sheet = page.getByRole('dialog', { name: 'تسجيل عادة' });
  await expect(sheet).toBeVisible();
  await expectNoSeriousA11y(page);
  await shot(page, 'quick-log-390');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(plus).toBeFocused();
});

test('AI line: a line of the day summary says why, hides with one tap and comes back with «تراجع», at 390', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 390);
  // The seeded day has an insight, so the lines are the AI's (with «لماذا هذا؟»); a day without one has the plain line.
  const line = page.locator('.ai-line').first();
  await expect(line).toBeVisible();
  const why = line.getByRole('button', { name: 'لماذا هذا؟' });
  if ((await why.count()) > 0) {
    await why.click();
    await expect(why).toHaveAttribute('aria-expanded', 'true');
  } else {
    await expect(line).toContainText('كيف حُسب: من أرقام اليوم على هذا الجهاز، بلا ذكاء اصطناعي.');
    await expect(line).not.toContainText('تقدير');
  }
  await line.scrollIntoViewIfNeeded();
  await shot(page, 'ai-line-open-390');
  const count = await page.locator('.ai-line').count();
  await line.getByRole('button', { name: /إخفاء/ }).click();
  await expect(page.locator('.ai-line')).toHaveCount(count - 1);
  await shot(page, 'ai-line-hidden-390');
  await page.getByRole('button', { name: 'تراجع' }).click();
  await expect(page.locator('.ai-line')).toHaveCount(count);
});

// m14 and m11: nothing on entry; the first tick on this device offers the install card and celebrates the row;
// «كيف أثبّت؟» opens the three steps in place; «ليس الآن» ends it for good (it stays gone after a reload).
test('install card and celebration at 390: after the first tick only, steps in place, gone for good after «ليس الآن»', async ({
  paired: page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 390);
  await expect(page.locator('.install-card')).toHaveCount(0);

  // The desktop project has run its own tick habit by now (offline.spec leaves it done); the habit of the
  // phone project is untouched until that project runs, and the tick is taken back below.
  const row = page.locator(`li.habit-row[data-code="${PROJECT_DATA.mobile.tickCode}"]`);
  await expect(row).toBeVisible();
  test.skip((await row.locator('.check-row').getAttribute('aria-pressed')) === 'true', 'an earlier run left this habit done');
  await row.locator('.check-row').click();
  await expect(row.locator('.check-row')).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toHaveClass(/habit-cele/);
  await shot(page, 'celebration-390');

  const card = page.locator('.install-card');
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'تثبيت', exact: true })).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'install-card-390');
  const how = card.getByRole('button', { name: 'كيف أثبّت؟' });
  await how.click();
  await expect(how).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.install-steps li')).toHaveCount(3);
  await shot(page, 'install-steps-390');
  await expectNoSeriousA11y(page);

  // take the tick back inside the five-second window, so that the shared day is left as it was found
  await row.locator('.check-row').click();
  await expect(row.locator('.check-row')).toHaveAttribute('aria-pressed', 'false');

  await card.getByRole('button', { name: 'ليس الآن' }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('.install-card')).toHaveCount(0);
});

test('the section switch and the header capsule at 390', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/focus');
  await expect(page.getByRole('heading', { level: 1, name: 'التركيز' })).toBeVisible();
  const section = page.getByRole('navigation', { name: 'أقسام الجلسات' });
  await expect(section.getByRole('link')).toHaveText(['التركيز', 'التنفّس']);
  await expect(page.getByRole('banner').getByRole('button', { name: 'سؤال' })).toBeVisible();
  await expectNoHorizontalScroll(page);
});
