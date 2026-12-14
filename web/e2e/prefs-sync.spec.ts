import type { Browser, Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { pairFreshUser } from './account';
import { API_URL, expect, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// V2-P8: the favorites and the quick rail follow one person to their other browser. A new ordinary person
// of its own (never the owner, whose rail the other specs read), paired in two browser contexts: what is
// starred and hidden in the first shows in the second after a reload, through the server.

async function pairedContext(browser: Browser, baseURL: string, code: string): Promise<Page> {
  const context = await browser.newContext({ baseURL, locale: 'ar-SA', timezoneId: 'Asia/Riyadh', viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto('/pair');
  await page.getByLabel('كود الإقران').fill(code);
  await page.getByRole('button', { name: 'إقران هذا الجهاز' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  return page;
}

const railNames = (page: Page): Promise<(string | null)[]> =>
  page
    .getByRole('complementary', { name: 'اختصارات سريعة' })
    .getByRole('link')
    .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));

test('a favorite and the quick rail set in one browser show in the second after a reload', async ({ browser, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one run is enough: the rail shows at 1200px and up');
  const baseURL = testInfo.project.use.baseURL as string;
  const first = await request.post(`${API_URL}/__e2e/pair-code?fresh=true`);
  expect(first.ok(), 'POST /__e2e/pair-code?fresh=true').toBe(true);
  const person = (await first.json()) as { code: string; user_id: string };
  const a = await pairedContext(browser, baseURL, person.code);
  const second = await request.post(`${API_URL}/__e2e/pair-code?user=${person.user_id}`);
  expect(second.ok(), 'POST /__e2e/pair-code?user=').toBe(true);
  const b = await pairedContext(browser, baseURL, ((await second.json()) as { code: string }).code);
  const before = await railNames(b);
  expect(before).toEqual(await railNames(a));

  // A: a task starred, and the morning hidden from the rail; both reach the server
  const title = `مهمة تتبع الشخص ${Date.now().toString(36)}`;
  await a.goto('/tasks');
  await a.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await a.getByRole('button', { name: 'إضافة', exact: true }).click();
  const starred = a.waitForResponse((r) => r.url().includes('/v1/events') && r.request().method() === 'POST' && (r.request().postData() ?? '').includes('"favorites"'), { timeout: SYNC_TIMEOUT });
  await a.getByRole('button', { name: `إضافة إلى المفضلة: ${title}` }).click();
  expect((await starred).ok()).toBe(true);

  const rail = a.getByRole('complementary', { name: 'اختصارات سريعة' });
  await rail.getByRole('button', { name: 'تخصيص' }).click();
  const dialog = a.getByRole('dialog', { name: 'تخصيص الاختصارات' });
  const hidden = a.waitForResponse((r) => r.url().includes('/v1/events') && r.request().method() === 'POST' && (r.request().postData() ?? '').includes('"quick_rail"'), { timeout: SYNC_TIMEOUT });
  await dialog.getByRole('switch', { name: 'الصباح' }).click();
  await dialog.getByRole('button', { name: 'إغلاق' }).click();
  expect((await hidden).ok()).toBe(true);
  const after = await railNames(a);
  expect(after).not.toContain('الصباح');

  // B: the same person, its own browser: after a reload it has both
  await b.reload();
  await expect(b.locator('.sidebar').getByRole('list', { name: 'المفضلة' }).getByRole('link').first()).toContainText(title, { timeout: SYNC_TIMEOUT });
  await expect.poll(() => railNames(b), { timeout: SYNC_TIMEOUT }).toEqual(after);
  // and they stay through another reload (kept on B's device now)
  await b.reload();
  await expect(b.locator('.sidebar').getByRole('list', { name: 'المفضلة' }).getByRole('link').first()).toContainText(title);
  await expect.poll(() => railNames(b)).toEqual(after);

  await a.context().close();
  await b.context().close();
});

test('«تنبيهات ذكية»: under the notifications, at 390 and 1440, light and dark', async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the widths and schemes are set here: one run is enough');
  await pairFreshUser(page, request);
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width >= 1200 ? 900 : 844 });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.goto('/settings?section=nudges');
      const part = page.locator('#settings-nudges');
      await expect(part.getByRole('heading', { level: 3, name: 'تنبيهات ذكية' })).toBeFocused();
      await expect(page.locator('#settings-notifications #settings-nudges')).toHaveCount(1);
      await part.getByRole('radio', { name: 'مباشرة' }).click();
      await expect(part.getByRole('list', { name: 'أمثلة' }).getByRole('listitem')).toHaveCount(3);
      // the six choices of the daily limit sit on one row, at 390 too
      const tops = await part
        .getByRole('radiogroup', { name: 'الحد اليومي' })
        .getByRole('radio')
        .evaluateAll((radios) => radios.map((r) => Math.round(r.getBoundingClientRect().top)));
      expect(tops).toHaveLength(6);
      expect(new Set(tops).size).toBe(1);
      await expectNoHorizontalScroll(page);
      await expectTargets44(page);
      await expectNoSeriousA11y(page);
      await part.scrollIntoViewIfNeeded();
      await shot(page, `settings-nudges-${width}-${scheme}`);
      await part.getByRole('radio', { name: 'هادئة' }).click();
    }
  }
});
