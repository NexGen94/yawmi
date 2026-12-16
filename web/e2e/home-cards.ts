import { expect, type Page } from '@playwright/test';

/** (The page's own button, not the one of the quick rail, which has the same name.) Turns a card of the home board on in «تخصيص» when it is off (the day summary, the quick access and the day
 *  entries start off), and closes the sheet. `name` is the card's name in the sheet. */
export async function showHomeCard(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'تخصيص الرئيسية' });
  const toggle = sheet.getByRole('switch', { name });
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
}

/** Opens the folded habit groups of the home page, so that every row can be read. The card folds the groups that are
 *  not «الآن» to a line each when it would pass nine rows (an account with many habits does), and a reload folds them
 *  again: call it after each load that reads a row. */
export async function openHabitGroups(page: Page): Promise<void> {
  // The card draws its groups only once the habits are read: counting the folds before that finds none (a slow run does).
  await page.locator('.due-habits .habit-group').first().waitFor();
  const folded = page.locator('.group-fold-btn[aria-expanded="false"]');
  while ((await folded.count()) > 0) await folded.first().click();
}
