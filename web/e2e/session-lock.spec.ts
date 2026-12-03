import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';

// Issue 81, case 3. A sign-in or a pairing that timed out leaves the browser locked in «تعذّر التحقق من
// الجلسة» until whose session is in force is learned. An account that was disabled or deleted never
// answers that, so the locked screen always offers «الخروج والبدء من جديد». It needs one answer from the
// server's logout (any answer below 500: the route is idempotent and clears the cookie), and without
// one it keeps the lock and says a connection is needed, so a session that may be alive is never
// left looking ended.

/**
 * The trap itself: the refresh still answers with the real response, but the identity check is
 * refused (a disabled or deleted account), so «whose session is in force» can never be learned.
 * With the refresh refused too, «إعادة المحاولة» would settle to «nobody» and the lock would end by itself.
 */
async function lockAsDisabledAccount(page: Page): Promise<void> {
  // The state a timed-out change of person leaves: the flag the app itself writes, found on load.
  await page.evaluate(() => localStorage.setItem('yawmi.unresolved', JSON.stringify({ previous: null })));
  await page.route('**/v1/auth/refresh', async (route) => route.fulfill({ response: await route.fetch() }));
  await page.route('**/v1/me', (route) => route.fulfill({ status: 403, json: { detail: 'x' } }));
  await page.reload();
  await expect(page.getByRole('alertdialog', { name: 'تعذّر التحقق من الجلسة' })).toBeVisible();
}

test('the locked screen offers «الخروج والبدء من جديد», and it leaves while the server refuses the account', async ({ paired: page }) => {
  await page.route('**/v1/auth/logout', (route) => route.fulfill({ status: 403, json: { detail: 'x' } }));
  await lockAsDisabledAccount(page);

  const lock = page.getByRole('alertdialog', { name: 'تعذّر التحقق من الجلسة' });
  // «إعادة المحاولة» cannot end it: the identity check stays refused, so the lock stays.
  await lock.getByRole('button', { name: 'إعادة المحاولة' }).click();
  await expect(lock).toBeVisible();
  await expect(lock.getByRole('button', { name: 'إعادة المحاولة' })).toBeEnabled();

  // The click ends in a new page load, so read the storage only after it.
  await Promise.all([page.waitForEvent('load'), lock.getByRole('button', { name: 'الخروج والبدء من جديد' }).click()]);

  await page.waitForURL((url) => url.pathname === '/login');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('yawmi.unresolved'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('yawmi.user'))).toBeNull();
  // It survives a reload no more: the sign-in page loads without the lock.
  await page.reload();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('with no connection to the server the lock stays and says a connection is needed, then leaves once it is back', async ({ paired: page }) => {
  await page.route('**/v1/auth/logout', (route) => route.abort('connectionrefused'));
  await lockAsDisabledAccount(page);
  const lock = page.getByRole('alertdialog', { name: 'تعذّر التحقق من الجلسة' });
  const away = lock.getByRole('button', { name: 'الخروج والبدء من جديد' });
  const here = page.url();
  const userBefore = await page.evaluate(() => localStorage.getItem('yawmi.user'));

  await away.click();

  // The server never answered the logout: the session on it may be alive, so nothing changed.
  await expect(lock.getByText('تعذّر إنهاء الجلسة على الخادم')).toBeVisible();
  await expect(away).toBeEnabled();
  expect(page.url()).toBe(here);
  expect(await page.evaluate(() => localStorage.getItem('yawmi.unresolved'))).not.toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('yawmi.user'))).toBe(userBefore);

  // The connection returns: the same button leaves.
  await page.route('**/v1/auth/logout', (route) => route.fulfill({ status: 204 }));
  await Promise.all([page.waitForEvent('load'), away.click()]);
  await page.waitForURL((url) => url.pathname === '/login');
  expect(await page.evaluate(() => localStorage.getItem('yawmi.unresolved'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('yawmi.user'))).toBeNull();
});
