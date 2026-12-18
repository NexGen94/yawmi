import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { settleAnimations } from './a11y';
import { expectNoHorizontalScroll, shot } from './shots';

// Editing and deleting an appointment from the calendar against the real test server (V2-F10): a fresh
// pairing and a fixed clock (Wednesday 2026-11-11, 09:00 in Riyadh). Each run adds its own appointment
// under a title of its own, in the past of the server's clock (no cap reached).

const NOW = new Date('2026-11-11T09:00:00+03:00');
const DAY = '2026-11-11';

async function open(page: Page, search: string): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.goto(`/calendar${search}`);
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
}

/** Adds an appointment at 16:00 on `DAY` through «جديد» and returns its title. */
async function addOne(page: Page): Promise<string> {
  const title = `طبيب ${Date.now().toString(36)}`;
  await open(page, `?view=week&day=${DAY}&new=event&time=16:00`);
  const dialog = page.getByRole('dialog', { name: 'جديد' });
  await dialog.getByLabel('العنوان').fill(title);
  await dialog.getByRole('button', { name: 'حفظ الموعد' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: `أُضيف الموعد: ${title}` })).toBeVisible();
  return title;
}

test('the row opens the appointment; a new title is saved, then «حذف الموعد» and «تراجع» put it back', async ({ paired: page }) => {
  const title = await addOne(page);
  const panel = page.locator('.cal-panel');
  await panel.getByRole('button', { name: new RegExp(`^${title}`) }).click();
  const sheet = page.getByRole('dialog', { name: 'تعديل الموعد' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('العنوان')).toHaveValue(title);
  await expect(sheet.getByLabel('يبدأ')).toHaveValue('16:00');

  const renamed = `${title} الأسنان`;
  await sheet.getByLabel('العنوان').fill(renamed);
  await sheet.getByRole('button', { name: 'حفظ التعديل' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: `حُفظ تعديل الموعد: ${renamed}` })).toBeVisible();
  await expect(panel.getByRole('button', { name: new RegExp(`^${renamed}`) })).toBeVisible();

  await panel.getByRole('button', { name: new RegExp(`^${renamed}`) }).press('Enter');
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'حذف الموعد' }).click();
  const ask = page.getByRole('dialog', { name: 'حذف الموعد؟' });
  await ask.getByRole('button', { name: 'حذف الموعد' }).click();
  await expect(page.getByRole('status').filter({ hasText: `حُذف الموعد: ${renamed}` })).toBeVisible();
  await expect(panel.getByRole('button', { name: new RegExp(`^${renamed}`) })).toHaveCount(0);

  await page.getByRole('button', { name: 'تراجع' }).click();
  await expect(page.getByRole('status').filter({ hasText: `أُعيد الموعد: ${renamed}` })).toBeVisible();
  await expect(panel.getByRole('button', { name: new RegExp(`^${renamed}`) })).toBeVisible();
});

test('the edit sheet at 390 and 1440, light and dark', async ({ paired: page }) => {
  const title = await addOne(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, `?view=week&day=${DAY}`);
      await page.locator('.cal-panel').getByRole('button', { name: new RegExp(`^${title}`) }).click();
      await expect(page.getByRole('dialog', { name: 'تعديل الموعد' })).toBeVisible();
      await settleAnimations(page);
      await expectNoHorizontalScroll(page);
      await shot(page, `calendar-edit-sheet-${width}-${scheme}`);
      const sheet = page.getByRole('dialog', { name: 'تعديل الموعد' });
      await sheet.getByRole('combobox', { name: 'التنبيه', exact: true }).selectOption('custom');
      await sheet.getByLabel('المدة (التنبيه)').fill('3');
      await expect(sheet.getByText('قبل 3 دقائق.')).toBeVisible();
      await expectNoHorizontalScroll(page);
      await shot(page, `calendar-edit-custom-${width}-${scheme}`);
    }
  }
});
