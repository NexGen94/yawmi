import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { settleAnimations } from './a11y';
import { expectNoHorizontalScroll, shot } from './shots';

// «جديد» on the calendar against the real test server (V2-P10): a fresh pairing and a fixed clock
// (Wednesday 2026-11-11, 09:00 in Riyadh), so nothing depends on the day the suite runs on. Each run adds
// its own appointment under a title of its own, in the past of the server's clock (no cap reached).

const NOW = new Date('2026-11-11T09:00:00+03:00');
const DAY = '2026-11-11';

async function open(page: Page, search: string): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.goto(`/calendar${search}`);
  await expect(page.getByRole('heading', { level: 1, name: 'التقويم' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
}

test('an empty hour opens «جديد» on its day and hour, and the appointment is drawn once saved', async ({ paired: page }) => {
  const title = `طبيب ${Date.now().toString(36)}`;
  await open(page, `?view=week&day=${DAY}`);
  await page.getByRole('button', { name: 'إضافة في 14:00' }).click();
  const dialog = page.getByRole('dialog', { name: 'جديد' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('اليوم', { exact: true })).toHaveValue(DAY);
  await expect(dialog.getByLabel('يبدأ')).toHaveValue('14:00');
  await expect(dialog.getByLabel('ينتهي')).toHaveValue('15:00');

  await dialog.getByLabel('العنوان').fill(title);
  await dialog.getByRole('combobox', { name: 'التنبيه', exact: true }).selectOption('30');
  await dialog.getByRole('button', { name: 'حفظ الموعد' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: `أُضيف الموعد: ${title}` })).toBeVisible();

  const cell = page.locator(`[role="gridcell"][data-day="${DAY}"]`);
  await expect(cell).toContainText(`14:00 ${title}`);
  const panel = page.locator('.cal-panel');
  await expect(panel.getByRole('heading', { name: /المواعيد/ })).toBeVisible();
  await expect(panel.getByText('14:00 – 15:00').first()).toBeVisible();
});

test('?new=event opens «جديد» on today; «+» opens it on the selected day', async ({ paired: page }) => {
  await open(page, '?new=event');
  const dialog = page.getByRole('dialog', { name: 'جديد' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('اليوم', { exact: true })).toHaveValue(DAY);
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(dialog).toBeHidden();

  await open(page, '?view=week&day=2026-11-13');
  await page.getByRole('button', { name: 'جديد: موعد أو مهمة' }).click();
  await expect(dialog.getByLabel('اليوم', { exact: true })).toHaveValue('2026-11-13');
});

test('the sheet and the hours at 390 and 1440, light and dark', async ({ paired: page }) => {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, `?view=week&day=${DAY}`);
      await expectNoHorizontalScroll(page);
      await shot(page, `calendar-new-page-${width}-${scheme}`);
      await open(page, `?view=week&day=${DAY}&new=event&time=14:00`);
      await expect(page.getByRole('dialog', { name: 'جديد' })).toBeVisible();
      await settleAnimations(page);
      await shot(page, `calendar-new-sheet-${width}-${scheme}`);
    }
  }
});
