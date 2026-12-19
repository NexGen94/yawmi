import type { Page } from '@playwright/test';

import { expect } from './fixtures';

/** The tasks page, open: its heading is drawn. */
export async function openTasks(page: Page): Promise<void> {
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { level: 1, name: 'المهام' })).toBeVisible();
}

/** A task added by the quick add of the tasks page, then ticked; the caller checks the notice it expects. */
export async function addAndTick(page: Page, title: string): Promise<void> {
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: `إنجاز: ${title}`, exact: true }).click();
}
