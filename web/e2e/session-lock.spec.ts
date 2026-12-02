import { expect, test } from './fixtures';

// Issue 81, case 3. A sign-in or a pairing that timed out leaves the browser locked in «تعذّر التحقق من
// الجلسة» until whose session is in force is learned. An account that was disabled or deleted never
// answers that, so the locked screen always offers «الخروج والبدء من جديد», which needs no answer.

test('the locked screen offers «الخروج والبدء من جديد», and it leaves while the server refuses everything', async ({ paired: page }) => {
  // The state a timed-out change of person leaves: the flag the app itself writes, found on load.
  await page.evaluate(() => localStorage.setItem('yawmi.unresolved', JSON.stringify({ previous: null })));
  // A disabled or deleted account: the identity check, the refresh and the logout are all refused.
  await page.route('**/v1/me', (route) => route.fulfill({ status: 403, json: { detail: 'x' } }));
  await page.route('**/v1/auth/refresh', (route) => route.fulfill({ status: 403, json: { detail: 'x' } }));
  await page.route('**/v1/auth/logout', (route) => route.fulfill({ status: 403, json: { detail: 'x' } }));
  await page.reload();

  const lock = page.getByRole('alertdialog', { name: 'تعذّر التحقق من الجلسة' });
  await expect(lock).toBeVisible();
  await expect(lock.getByRole('button', { name: 'إعادة المحاولة' })).toBeVisible();
  await lock.getByRole('button', { name: 'الخروج والبدء من جديد' }).click();

  await page.waitForURL((url) => url.pathname === '/login');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('yawmi.unresolved'))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('yawmi.user'))).toBeNull();
  // It survives a reload no more: the sign-in page loads without the lock.
  await page.reload();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});
