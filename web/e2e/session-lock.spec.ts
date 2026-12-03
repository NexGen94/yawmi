import type { Page } from '@playwright/test';

import { expect, test } from './fixtures';

// Issue 81, case 3. A sign-in or a pairing that timed out leaves the browser locked in «تعذّر التحقق من
// الجلسة» until whose session is in force is learned. An account that was disabled or deleted never
// answers that, so the locked screen always offers «الخروج والبدء من جديد». It needs one answer from the
// server's logout to succeed (a 2xx: the real route answers 204 and clears the cookie for every account
// state), and without one it keeps the lock and says the server could not be reached, so a session
// that may be alive is never left looking ended. Any other answer (a limiter's 429, a filter's 403)
// came from something in front of the route: it cleared nothing, so the lock stays.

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

/** Whether the browser still holds the HttpOnly refresh cookie of the session. */
async function holdsRefreshCookie(page: Page): Promise<boolean> {
  return (await page.context().cookies()).some((cookie) => cookie.name === 'yawmi_rt');
}

test('the locked screen offers «الخروج والبدء من جديد», and it leaves while the server refuses the account: the real logout clears the cookie', async ({ paired: page }) => {
  // The logout is not mocked: the real route runs, ends the session on the server and clears the cookie.
  expect(await holdsRefreshCookie(page)).toBe(true);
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
  // The session is really over: the cookie is gone, and a refresh no longer finds anyone to sign in.
  expect(await holdsRefreshCookie(page)).toBe(false);
  const refresh = await page.request.post('/v1/auth/refresh', { data: {} });
  expect(refresh.status()).toBe(401);
  // It survives a reload no more: the sign-in page loads without the lock.
  await page.reload();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('a 429 from a limiter in front of the logout keeps the lock and the session: nothing was cleared', async ({ paired: page }) => {
  // A proxy in front of the app (a rate limiter, a filter) answers before the handler runs, so the
  // cookie and the session on the server are untouched, and leaving would only look like a sign-out.
  await page.route('**/v1/auth/logout', (route) => route.fulfill({ status: 429, json: { detail: 'x' } }));
  await lockAsDisabledAccount(page);
  const lock = page.getByRole('alertdialog', { name: 'تعذّر التحقق من الجلسة' });
  const away = lock.getByRole('button', { name: 'الخروج والبدء من جديد' });
  const here = page.url();
  const userBefore = await page.evaluate(() => localStorage.getItem('yawmi.user'));

  await away.click();

  await expect(lock.getByText('تعذّر إنهاء الجلسة على الخادم')).toBeVisible();
  await expect(away).toBeEnabled();
  expect(page.url()).toBe(here);
  expect(await page.evaluate(() => localStorage.getItem('yawmi.unresolved'))).not.toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('yawmi.user'))).toBe(userBefore);
  expect(await holdsRefreshCookie(page)).toBe(true);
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
