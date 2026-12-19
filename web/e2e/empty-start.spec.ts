import { expectNoSeriousA11y } from './a11y';
import { pairFreshUser } from './account';
import { expect, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// W15, S6: a brand-new account sees what each page is for and a way to begin, and none of the owner's
// data (the suite seeds habits and a plan for the owner only). «بداية صغيرة» opens the three-step wizard
// «العادة الأولى» (V3-08); nothing exists until its last step creates the first habit.

test('a fresh account: the empty home and habits, then the first habit through «بداية صغيرة»', async ({ page, request }) => {
  await pairFreshUser(page, request);

  // Home: the explanation and the small start, and no owner data.
  const start = page.getByRole('region', { name: 'البداية' });
  await expect(start).toBeVisible();
  await expect(start).toContainText('الرئيسية تجمع ما يخصّ اليوم');
  await expect(page.getByRole('region', { name: 'العادات المستحقة' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('e2e_');
  await expect(page.locator('body')).not.toContainText('الهدف التجريبي');
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
  await shot(page, 'empty-home');

  // Habits: the same start, the generic templates, and nothing but this account's own (none).
  await page.goto('/habits');
  await expect(page.getByRole('heading', { level: 1, name: 'العادات' })).toBeVisible();
  await expect(page.getByText('لا عادات بعد.')).toBeVisible();
  await expect(page.getByText(/العادات أفعال صغيرة تتكرر/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'قوالب عادات' }).getByRole('link').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('e2e_');
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
  await shot(page, 'empty-habits');

  // «بداية صغيرة»: the wizard opens (V3-08); the area, then the small step, then the reminder; nothing exists
  // until its last step.
  await page.getByRole('link', { name: 'بداية صغيرة' }).click();
  await expect(page).toHaveURL(/\/habits\/first$/);
  await expect(page.getByRole('heading', { level: 1, name: 'العادة الأولى' })).toBeVisible();
  await expect(page.getByText('الخطوة 1 من 3')).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectTargets44(page);
  await page.getByRole('radiogroup', { name: 'المجال' }).getByRole('radio', { name: 'النوم والراحة' }).check();
  await page.getByRole('button', { name: 'التالي' }).click();
  await expect(page.getByText('الخطوة 2 من 3')).toBeVisible();
  // the smallest template of the area is offered, as the editor was filled with it before
  const small = page.getByRole('radiogroup', { name: 'خطوة صغيرة' }).getByRole('radio', { name: /إطفاء الشاشات قبل النوم/ });
  await small.check();
  await expect(small).toBeChecked();
  await page.getByRole('button', { name: 'التالي' }).click();
  await expect(page.getByText('الخطوة 3 من 3')).toBeVisible();
  await page.getByRole('button', { name: 'إنشاء العادة' }).click();
  await expect(page).toHaveURL(/\/habits\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'إطفاء الشاشات قبل النوم' })).toBeVisible();

  await page.goto('/habits');
  await expect(page.getByText('إطفاء الشاشات قبل النوم').first()).toBeVisible();
  await expect(page.getByText('لا عادات بعد.')).toHaveCount(0);
});

// V3-13 (D-159, D-188): a page with nothing to show keeps its frame at every desk and tablet width, as V3-00 does: the
// empty words in a card across the content (`?screen=tasks&state=empty`), and a load that failed in a card across it
// too (`.card.err-card`), never a column of about 400px in the middle or at the start of the line.
const EMPTY_PAGES = [
  { path: '/habits', heading: 'العادات' },
  { path: '/habits/achievements', heading: 'إنجازاتي' },
  { path: '/day/log', heading: 'الحماس والامتنان' },
  { path: '/goals?view=tree', heading: 'الأهداف' },
  { path: '/goals?view=due', heading: 'الأهداف' },
  { path: '/review?tab=mood', heading: 'المراجعة' },
] as const;

/** The width of the first drawn `selector` against the room of the content (main less its padding). */
const share = (page: import('@playwright/test').Page, selector: string): Promise<{ block: number; room: number }> =>
  page.evaluate((sel) => {
    const main = document.querySelector('main') as HTMLElement;
    const style = getComputedStyle(main);
    const room = main.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const block = [...document.querySelectorAll<HTMLElement>(sel)].find((el) => el.getBoundingClientRect().width > 0);
    return { block: block?.getBoundingClientRect().width ?? 0, room };
  }, selector);

for (const width of [768, 1440]) {
  test(`at ${width} an empty page keeps its frame: the empty words are a card across the content`, async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desk and tablet widths: the desktop project');
    await page.setViewportSize({ width, height: 900 });
    await pairFreshUser(page, request);
    for (const { path, heading } of EMPTY_PAGES) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.locator('main .skeleton')).toHaveCount(0);
      const empty = page.locator('main .state-empty').first();
      await expect(empty).toBeVisible();
      const m = await share(page, 'main .state-empty');
      expect(m.block, `the empty block of ${path} at ${width} spans the content (${Math.round(m.block)} of ${Math.round(m.room)})`).toBeGreaterThanOrEqual(m.room * 0.9);
      expect(await empty.evaluate((el) => getComputedStyle(el).backgroundColor), `the empty block of ${path} is a drawn card`).not.toBe('rgba(0, 0, 0, 0)');
    }
  });

  test(`at ${width} a page that failed to load keeps its width: the error is a card across the content`, async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desk and tablet widths: the desktop project');
    await page.setViewportSize({ width, height: 900 });
    await pairFreshUser(page, request);
    // pages the home did not load, so none keeps a saved copy (with one the copy stays under a banner instead)
    await page.route('**/v1/**', (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.startsWith('/v1/auth/') || pathname.startsWith('/v1/devices/')) return route.fallback();
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{"detail":"e2e"}' });
    });
    for (const { path, heading } of [
      { path: '/habits', heading: 'العادات' },
      { path: '/day/log', heading: 'الحماس والامتنان' },
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page.locator('main .state-error').first()).toBeVisible();
      const m = await share(page, 'main .state-error');
      expect(m.block, `the error card of ${path} at ${width} spans the content (${Math.round(m.block)} of ${Math.round(m.room)})`).toBeGreaterThanOrEqual(m.room * 0.9);
    }
  });
}
