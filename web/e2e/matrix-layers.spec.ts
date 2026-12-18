import type { Page } from '@playwright/test';

import { expectFocusRing } from './a11y';
import { expect, test } from './fixtures';
import { type Cell, CELLS, cellName, enterCell, inspectCell } from './matrix';
import { settle } from './sweep';

// The matrix (e2e/matrix.ts) on the layers over a page: the assistant's side panel (the header's «سؤال», the pill
// at 1440 and the capsule at 390), and the three quick adds of «جديد» / «+». Each must fit the window, keep Tab
// inside, and give the focus back to its opener on Escape. One test per layer and cell.

test.describe.configure({ mode: 'parallel' });

for (const cell of CELLS) {
  test(`the assistant panel ${cellName(cell)}: fits, rings, Escape returns the focus`, async ({ paired: page }) => {
    await enterCell(page, cell);
    await page.goto('/day');
    await settle(page, 'اليوم');
    const opener = page.getByRole('banner').getByRole('button', { name: 'سؤال' });
    await opener.click();
    const panel = page.getByRole('dialog', { name: 'مساعد يومي' });
    await expect(panel).toBeVisible();
    await expect(panel.getByLabel('السؤال')).toBeFocused();
    await inspectCell(page, cell, panel);
    expect(await panel.evaluate((el) => el.contains(document.activeElement)), 'Tab stays inside the panel').toBe(true);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
    await expectFocusRing(page);
  });
}

/** «جديد» in the top bar (640 px and up) or the round «+» of the bottom bar, then `item` of its menu. */
async function openNew(page: Page, cell: Cell, item: 'مهمة' | 'موعد' | 'تسجيل عادة'): Promise<void> {
  const opener =
    cell.width >= 640 ? page.getByRole('banner').getByRole('button', { name: 'جديد' }) : page.getByRole('navigation', { name: 'التنقل الرئيسي' }).getByRole('button', { name: 'إضافة سريعة' });
  await opener.click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

const QUICK_ADDS = [
  { item: 'مهمة', dialog: 'مهمة جديدة' },
  { item: 'موعد', dialog: 'جديد' },
  { item: 'تسجيل عادة', dialog: 'تسجيل عادة' },
] as const;

for (const { item, dialog } of QUICK_ADDS) {
  for (const cell of CELLS) {
    test(`the quick add «${item}» ${cellName(cell)}`, async ({ paired: page }) => {
      await enterCell(page, cell);
      await page.goto('/');
      await settle(page, 'الرئيسية');
      await openNew(page, cell, item);
      // the quick log is a sheet (a dialog) on a phone and a panel beside its opener (a region) from 640 px
      const role = item === 'تسجيل عادة' && cell.width >= 640 ? 'region' : 'dialog';
      const layer = page.getByRole(role, { name: dialog, exact: true });
      await expect(layer).toBeVisible();
      await inspectCell(page, cell, layer);
      await page.keyboard.press('Escape');
      await expect(layer).toBeHidden();
    });
  }
}
