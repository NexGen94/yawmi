import { expect, type Page } from '@playwright/test';

/** Turns a card of the home board on in «تخصيص» when it is off (the day summary, the quick access and the day
 *  entries start off), and closes the sheet. `name` is the card's name in the sheet. */
export async function showHomeCard(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole('button', { name: 'تخصيص' }).click();
  const sheet = page.getByRole('dialog', { name: 'تخصيص الرئيسية' });
  const toggle = sheet.getByRole('switch', { name });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
}
