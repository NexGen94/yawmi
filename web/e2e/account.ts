import { expect, type APIRequestContext, type Page } from '@playwright/test';

import { API_URL } from './fixtures';

/** A page paired as a brand-new ordinary user (not the owner): no habit, no goal, no setting. The test
 *  server makes the user with `?fresh=true` (api/tools/e2e_server.py). The owner's account is never
 *  deleted by a spec. */
export async function pairFreshUser(page: Page, request: APIRequestContext): Promise<void> {
  const res = await request.post(`${API_URL}/__e2e/pair-code?fresh=true`);
  expect(res.ok(), 'POST /__e2e/pair-code?fresh=true').toBe(true);
  const { code } = (await res.json()) as { code: string };
  await page.goto('/pair');
  await page.getByLabel('كود الإقران').fill(code);
  await page.getByRole('button', { name: 'إقران هذا الجهاز' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
}
