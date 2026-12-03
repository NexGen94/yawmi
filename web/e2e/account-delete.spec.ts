import { readFile } from 'node:fs/promises';

import { expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { pairFreshUser } from './account';
import { API_URL, expect, newPairCode, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// W15: «الخصوصية وبياناتي» of the settings, end to end, as a brand-new ordinary user: the export
// download, the deletion in the page's own dialog (a typed word first), the neutral page that follows,
// and what the browser forgot. The owner's account is never deleted (the route refuses it with 409).
// The test server has no Supabase service key, so the identity step waits for the owner: the outcome is
// `pending_identity` (the data is deleted, the heading says the account is). The refused re-sign-in is
// proved on the server (tests/test_account_delete_api.py) and in the pages (tests/pages): the e2e
// server has no Supabase stub (no JWKS, no sign-in), so «sign in again while pending gets 409
// account_deleting» is not driven from here.

test('settings: the privacy section, the export file, the deletion, and the deleted page', async ({ page, request }) => {
  await pairFreshUser(page, request);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'الإعدادات' })).toBeVisible();
  const section = page.getByRole('region', { name: 'الخصوصية وبياناتي' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('link', { name: /سياسة الخصوصية/ })).toHaveAttribute('href', '/privacy');
  await expect(section.getByRole('link', { name: /شروط الاستخدام/ })).toHaveAttribute('href', '/terms');
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
  await shot(page, 'settings-privacy');

  // The export: a real download of the file, named with the date, in the version-1 shape.
  const download = page.waitForEvent('download');
  await section.getByRole('button', { name: 'تصدير البيانات' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^yawmi-export-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await file.path();
  const body = JSON.parse(await readFile(path, 'utf8')) as { format: string; version: number; tables: Record<string, unknown[]> };
  expect(body.format).toBe('yawmi-export');
  expect(body.version).toBe(1);
  expect(body.tables.habits).toEqual([]); // a new account starts empty
  expect(body.tables.devices).toHaveLength(1);
  await expect(section.getByText(/تم إنشاء الملف/)).toBeVisible();

  // The deletion: the dialog explains, the button waits for the typed word, cancel does nothing.
  await section.getByRole('button', { name: 'حذف الحساب' }).click();
  const dialog = page.getByRole('dialog', { name: 'حذف الحساب' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('النسخ الاحتياطية');
  const confirm = dialog.getByRole('button', { name: 'حذف الحساب نهائياً' });
  await expect(confirm).toBeDisabled();
  await expectNoSeriousA11y(page);
  await shot(page, 'settings-delete-dialog');
  // «تصدير البيانات أولاً»: the file downloads and the result is told inside the dialog (the page behind it is inert)
  const again = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'تصدير البيانات أولاً' }).click();
  await again;
  await expect(dialog.getByText(/تم إنشاء الملف/)).toBeVisible();
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings$/);

  await section.getByRole('button', { name: 'حذف الحساب' }).click();
  await page.getByLabel(/كتابة كلمة/).fill('حذف');
  await expect(confirm).toBeEnabled();
  await confirm.click();

  // The neutral page, and nothing of the person left on this browser.
  await expect(page).toHaveURL(/\/account-deleted/);
  await expect(page.getByRole('heading', { level: 1, name: 'تم حذف الحساب' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'الانتقال إلى صفحة الدخول' })).toHaveAttribute('href', '/login');
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
  await shot(page, 'account-deleted');
  // one action only: the skip link and that link are the whole tab order, and each shows its ring
  await settleAnimations(page);
  expect(await expectRingAtEveryTabStop(page)).toBeGreaterThanOrEqual(2);
  const left = await page.evaluate(async () => ({
    storage: Object.keys(localStorage).filter((k) => k.startsWith('yawmi-sb') || k.startsWith('yawmi.draft.')),
    databases: ((await indexedDB.databases?.()) ?? []).map((d) => d.name ?? '').filter((n) => n.startsWith('yawmi-user-')),
  }));
  expect(left.storage).toEqual([]);
  expect(left.databases).toEqual([]);

  // The account is gone on the server too: its session no longer refreshes, and a page that needs one
  // goes to the sign-in.
  const refresh = await page.request.post('/v1/auth/refresh');
  expect(refresh.status()).toBe(401);
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByRole('heading', { level: 1, name: 'الدخول' })).toBeVisible();
});

test('the owner account is refused by the server and nothing changes', async ({ request }) => {
  const code = await newPairCode(request);
  const paired = await request.post(`${API_URL}/v1/devices/pair`, { data: { code, name: 'قراءة الاختبار', kind: 'web' } });
  expect(paired.ok()).toBe(true);
  const { access_token: token } = (await paired.json()) as { access_token: string };
  const headers = { Authorization: `Bearer ${token}` };
  const refused = await request.post(`${API_URL}/v1/account/delete`, { headers, data: { confirm: true } });
  expect(refused.status()).toBe(409);
  expect(refused.headers()['x-yawmi-error']).toBe('owner_account');
  // no confirmation, no deletion either
  const unconfirmed = await request.post(`${API_URL}/v1/account/delete`, { headers, data: {} });
  expect(unconfirmed.status()).toBe(422);
  // the owner's data is untouched (the other specs of the suite read it)
  const me = await request.get(`${API_URL}/v1/me`, { headers });
  expect(((await me.json()) as { is_owner: boolean }).is_owner).toBe(true);
});
