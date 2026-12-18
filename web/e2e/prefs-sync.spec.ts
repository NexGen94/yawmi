import type { Browser, Page } from '@playwright/test';

import { expectNoSeriousA11y } from './a11y';
import { pairFreshUser } from './account';
import { API_URL, expect, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// V2-P8, V3-02: the favorites follow one person to their other browser (the quick rail is gone, D-171: the
// server keeps its `quick_rail` value, the app no longer reads or writes it). A new ordinary person of its own,
// paired in two browser contexts: what is starred in the first shows in the second after a reload, through the
// server, and neither browser sends or draws a quick rail.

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

test('a favorite set in one browser shows in the second after a reload, and no quick rail is sent or drawn', async ({ browser, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one run is enough: the side panel with the favorites shows at 1200px and up');
  const baseURL = testInfo.project.use.baseURL as string;
  const first = await request.post(`${API_URL}/__e2e/pair-code?fresh=true`);
  expect(first.ok(), 'POST /__e2e/pair-code?fresh=true').toBe(true);
  const person = (await first.json()) as { code: string; user_id: string };
  const a = await pairedContext(browser, baseURL, person.code);
  const second = await request.post(`${API_URL}/__e2e/pair-code?user=${person.user_id}`);
  expect(second.ok(), 'POST /__e2e/pair-code?user=').toBe(true);
  const b = await pairedContext(browser, baseURL, ((await second.json()) as { code: string }).code);
  await expect(a.locator('.quick-rail, .quick-fab')).toHaveCount(0);
  await expect(b.locator('.quick-rail, .quick-fab')).toHaveCount(0);
  const sentRail: string[] = [];
  a.on('request', (r) => {
    if (r.url().includes('/v1/events') && r.method() === 'POST' && (r.postData() ?? '').includes('"quick_rail"')) sentRail.push(r.url());
  });

  // A: a task starred; it reaches the server
  const title = `مهمة تتبع الشخص ${Date.now().toString(36)}`;
  await a.goto('/tasks');
  await a.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await a.getByRole('button', { name: 'إضافة', exact: true }).click();
  const starred = a.waitForResponse((r) => r.url().includes('/v1/events') && r.request().method() === 'POST' && (r.request().postData() ?? '').includes('"favorites"'), { timeout: SYNC_TIMEOUT });
  await a.getByRole('button', { name: `إضافة إلى المفضلة: ${title}` }).click();
  expect((await starred).ok()).toBe(true);

  // B: the same person, its own browser: after a reload it has the favorite
  await b.reload();
  await expect(b.locator('.sidebar').getByRole('list', { name: 'المفضلة' }).getByRole('link').first()).toContainText(title, { timeout: SYNC_TIMEOUT });
  // and they stay through another reload (kept on B's device now)
  await b.reload();
  await expect(b.locator('.sidebar').getByRole('list', { name: 'المفضلة' }).getByRole('link').first()).toContainText(title);
  expect(sentRail, 'no quick_rail event is sent').toEqual([]);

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
      // the three choices of the daily limit (1 to 3 while on, V3-09) sit on one row, at 390 too
      const tops = await part
        .getByRole('radiogroup', { name: 'الحد اليومي' })
        .getByRole('radio')
        .evaluateAll((radios) => radios.map((r) => Math.round(r.getBoundingClientRect().top)));
      expect(tops).toHaveLength(3);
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
