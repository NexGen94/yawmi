import type { Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { expect, test } from './fixtures';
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

test('home: exactly one primary button', async ({ paired: page }) => {
  await openHome(page, 1440);
  await expect(page.locator('main .btn-primary')).toHaveCount(1);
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

test('AI line: the plain line from the numbers, hidden with one tap and brought back with «تراجع», at 390', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  await openHome(page, 390);
  const plain = page.locator('.ai-line.ai-plain');
  await expect(plain).toBeVisible();
  await expect(plain).toContainText('كيف حُسب: من أرقام اليوم على هذا الجهاز، بلا ذكاء اصطناعي.');
  await expect(plain).not.toContainText('تقدير');
  await shot(page, 'ai-line-open-390');
  await plain.getByRole('button', { name: /إخفاء/ }).click();
  await expect(plain).toBeHidden();
  await shot(page, 'ai-line-hidden-390');
  await page.getByRole('button', { name: 'تراجع' }).click();
  await expect(plain).toBeVisible();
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
