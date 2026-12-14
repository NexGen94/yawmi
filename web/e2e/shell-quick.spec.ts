import type { APIRequestContext, Page } from '@playwright/test';

import { pairFreshUser } from './account';
import { expectNoSeriousA11y } from './a11y';
import { expect, riyadhToday, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// V2-P1 (D-158 م1, م2, م6): the full-width shell, the quick-action rail and the favorites in the side panel.
// The sizes are set with setViewportSize (the config has the 1280 and 390 projects only). The shots at 390,
// 1440 and 1920 in both schemes are read by the design review.

// The rail and the favorites follow the person across devices (V2-P8): what one test changes is kept on the
// server for that person. So every test that changes them, or counts them from the default, is a brand-new
// person of its own, never the shared owner.

type Scheme = 'light' | 'dark';

/** A brand-new person paired in this page, with one daily yes-or-no habit of its own; its code. */
async function freshPersonWithHabit(page: Page, request: APIRequestContext): Promise<string> {
  await pairFreshUser(page, request);
  const refreshed = await page.request.post('/v1/auth/refresh', { data: {} });
  expect(refreshed.ok(), 'POST /v1/auth/refresh').toBe(true);
  const { access_token: token } = (await refreshed.json()) as { access_token: string };
  const res = await page.request.post('/v1/habits', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      title_ar: 'عادة مفضلة',
      kind: 'boolean',
      unit: '',
      period: 'day',
      target_per_period: 1,
      schedule_kind: 'every_day',
      anchor: 'free',
      polarity: 'build',
    },
  });
  expect(res.ok(), 'POST /v1/habits').toBe(true);
  return ((await res.json()) as { code: string }).code;
}

async function open(page: Page, path: string, width: number, scheme: Scheme = 'light'): Promise<void> {
  await page.setViewportSize({ width, height: width >= 1200 ? 900 : 844 });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  await page.goto(path);
  await expect(page.locator('main#main h1').first()).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

interface Frame {
  viewport: number;
  main: number;
  /** The side padding of the main column, one side. */
  padding: number;
  sidebar: number;
  rail: number;
}

/** What the three zones take: the side panel (or the rail, or nothing under 640px), the quick rail
 *  (1200px and up), and the main column with its padding. */
async function frame(page: Page): Promise<Frame> {
  return page.evaluate(() => {
    const width = (selector: string): number => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el === null) return 0;
      const box = el.getBoundingClientRect();
      return box.width > 0 && getComputedStyle(el).position !== 'fixed' ? box.width : 0;
    };
    const main = document.querySelector<HTMLElement>('main#main');
    if (main === null) throw new Error('no main');
    return {
      viewport: document.documentElement.clientWidth,
      main: main.getBoundingClientRect().width,
      padding: parseFloat(getComputedStyle(main).paddingInlineStart),
      sidebar: width('.sidebar'),
      rail: width('.quick-rail'),
    };
  });
}

test('fills the width at 390, 1440, 1920', async ({ paired: page }) => {
  for (const width of [390, 1440, 1920]) {
    await open(page, '/', width);
    const f = await frame(page);
    // what is left of the window after the side panel, the quick rail and the main column is at most
    // the two paddings: nothing is held back by a maximum width
    expect(f.viewport - f.main - f.sidebar - f.rail, `at ${width}: ${JSON.stringify(f)}`).toBeLessThanOrEqual(2 * f.padding);
    expect(f.padding, `the side padding at ${width}`).toBe(width < 640 ? 16 : 20);
    await expectNoHorizontalScroll(page);
  }
});

// The pages the lead named: the main column takes everything the side panel and the quick rail leave.
const MAIN_PAGES = ['/', '/day', '/calendar', '/habits', '/tasks', '/goals', '/review', '/focus', '/breath', '/settings'];

test('every main page fills the width at 1440 and 1920', async ({ paired: page }) => {
  for (const width of [1440, 1920]) {
    for (const path of MAIN_PAGES) {
      await open(page, path, width);
      const f = await frame(page);
      expect(f.main, `${path} at ${width}: ${JSON.stringify(f)}`).toBeGreaterThanOrEqual(f.viewport - f.sidebar - f.rail - 2 * f.padding - 4);
      await expectNoHorizontalScroll(page);
    }
  }
});

test('the tasks and the calendar fill the main column, not only a capped strip of it', async ({ paired: page }) => {
  for (const path of ['/tasks', '/calendar']) {
    await open(page, path, 1920);
    const spread = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('main#main');
      if (main === null) throw new Error('no main');
      const inner = main.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(main).paddingInlineStart);
      let widest = 0;
      for (const child of main.children) {
        const box = child.getBoundingClientRect();
        if (box.width > widest) widest = box.width;
      }
      return { widest, inner: inner.width - 2 * pad };
    });
    expect(spread.widest, `${path}: the widest block of the page, against the column`).toBeGreaterThanOrEqual(spread.inner - 4);
  }
});

test('the quick rail: a 56px column at the inline end, five links, «تخصيص» last', async ({ page, request }) => {
  await pairFreshUser(page, request);
  await open(page, '/', 1440);
  const rail = page.getByRole('complementary', { name: 'اختصارات سريعة' });
  await expect(rail).toBeVisible();
  const box = await rail.boundingBox();
  const side = await page.locator('.sidebar').boundingBox();
  expect(box?.width).toBe(56);
  // Arabic: the side panel is at the right, the quick rail at the left, edge to edge and full height
  // (a classic scrollbar of up to 15px may sit at either edge)
  const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
  expect(box?.x ?? 99).toBeLessThanOrEqual(15);
  expect(Math.abs((side?.x ?? 0) + (side?.width ?? 0) - clientWidth)).toBeLessThanOrEqual(15);
  expect((box?.x ?? 0) + 56).toBeLessThan((side?.x ?? 0));
  expect(box?.height).toBe(900);
  const links = rail.getByRole('link');
  await expect(links).toHaveCount(5);
  await expect(links.nth(0)).toHaveAttribute('aria-label', 'عادة جديدة');
  await expect(links.nth(4)).toHaveAttribute('aria-label', 'الصباح');
  await expect(rail.getByRole('button').last()).toHaveAttribute('aria-label', 'تخصيص');
  await expectTargets44(page);
});

test('«مهمة جديدة» opens the form with the title focused; «في التقويم» opens it on today', async ({ paired: page }) => {
  await open(page, '/', 1440);
  const rail = page.getByRole('complementary', { name: 'اختصارات سريعة' });
  await rail.getByRole('link', { name: 'مهمة جديدة' }).click();
  const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'العنوان' })).toBeFocused();
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(dialog).toBeHidden();

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await page.getByRole('complementary', { name: 'اختصارات سريعة' }).getByRole('link', { name: 'في التقويم' }).click();
  const second = page.getByRole('dialog', { name: 'مهمة جديدة' });
  await expect(second).toBeVisible();
  await expect(second.getByRole('textbox', { name: 'يوم محدد' })).toHaveValue(riyadhToday());
});

test('«تخصيص»: hide and reorder at once, kept after a reload', async ({ page, request }) => {
  await pairFreshUser(page, request);
  await open(page, '/', 1440);
  const rail = page.getByRole('complementary', { name: 'اختصارات سريعة' });
  await rail.getByRole('button', { name: 'تخصيص' }).click();
  const dialog = page.getByRole('dialog', { name: 'تخصيص الاختصارات' });
  await expect(dialog.getByRole('switch')).toHaveCount(8);
  await dialog.getByRole('switch', { name: 'الصباح' }).click();
  await dialog.getByRole('switch', { name: 'التنفّس' }).click();
  await dialog.getByRole('button', { name: /^التنفّس، أعلى$/ }).click();
  await dialog.getByRole('button', { name: /^التنفّس، أعلى$/ }).click();
  const names = async (): Promise<(string | null)[]> => rail.getByRole('link').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  expect(await names()).toEqual(['عادة جديدة', 'مهمة جديدة', 'في التقويم', 'التنفّس', 'جلسة تركيز']);
  await expectNoSeriousA11y(page);
  await shot(page, 'quick-customize-1440');
  await dialog.getByRole('button', { name: 'إغلاق' }).click();

  await page.reload();
  const again = page.getByRole('complementary', { name: 'اختصارات سريعة' });
  await expect(again.getByRole('link')).toHaveCount(5);
  await expect
    .poll(async () => again.getByRole('link').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label'))))
    .toEqual(['عادة جديدة', 'مهمة جديدة', 'في التقويم', 'التنفّس', 'جلسة تركيز']);
});

test('under 1200px one floating «اختصارات» opens a drawer with the same links', async ({ page, request }) => {
  await pairFreshUser(page, request);
  for (const width of [390, 900]) {
    await open(page, '/', width);
    await expect(page.getByRole('complementary', { name: 'اختصارات سريعة' })).toHaveCount(0);
    const fab = page.getByRole('button', { name: 'اختصارات', exact: true });
    await expect(fab).toBeVisible();
    await expectTargets44(page);
    // above the bottom bar of the phone, not over it
    if (width < 640) {
      const bar = await page.locator('.bottom-bar .bar-tabs').boundingBox();
      const button = await fab.boundingBox();
      expect((button?.y ?? 0) + (button?.height ?? 0)).toBeLessThanOrEqual(bar?.y ?? 0);
    }
    await fab.click();
    const drawer = page.getByRole('dialog', { name: 'اختصارات سريعة' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('link')).toHaveCount(5);
    await expectNoSeriousA11y(page);
    await expectTargets44(page);
    await shot(page, `quick-drawer-${width}`);
    await drawer.getByRole('link', { name: /مهمة جديدة/ }).click();
    await expect(page.getByRole('dialog', { name: 'مهمة جديدة' })).toBeVisible();
    await expect(drawer).toBeHidden();
  }
});

test('favorites: a habit and a task starred show in the side panel, newest first, and last through a reload', async ({ page, request, projectName }) => {
  const code = await freshPersonWithHabit(page, request);
  await open(page, `/habits/${code}`, 1440);
  const side = page.locator('.sidebar');
  await expect(side.getByText('المفضلة', { exact: true })).toHaveCount(0);

  const star = page.getByRole('button', { name: 'إضافة إلى المفضلة', exact: true });
  await star.click();
  await expect(page.getByRole('button', { name: 'إزالة من المفضلة', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const favorites = side.getByRole('list', { name: 'المفضلة' });
  await expect(favorites.getByRole('link')).toHaveCount(1);
  await expect(favorites.getByRole('link').first()).toHaveAttribute('href', `/habits/${code}`);
  await expect(favorites.getByRole('link').first()).toHaveAttribute('aria-current', 'page');

  // a task: starred in its row, its link opens it
  const title = `مهمة مفضلة ${projectName} ${Date.now().toString(36)}`;
  await page.goto('/tasks');
  await expect(page.getByRole('textbox', { name: 'إضافة سريعة' })).toBeVisible();
  await page.getByRole('textbox', { name: 'إضافة سريعة' }).fill(title);
  await page.getByRole('button', { name: 'إضافة', exact: true }).click();
  await page.getByRole('button', { name: `إضافة إلى المفضلة: ${title}` }).click();
  await expect(side.getByRole('list', { name: 'المفضلة' }).getByRole('link')).toHaveCount(2);
  await expect(side.getByRole('list', { name: 'المفضلة' }).getByRole('link').first()).toContainText(title);
  await shot(page, 'favorites-tasks-1440');

  await page.reload();
  await expect(side.getByRole('list', { name: 'المفضلة' }).getByRole('link')).toHaveCount(2);
  await side.getByRole('list', { name: 'المفضلة' }).getByRole('link').first().click();
  await expect(page.getByRole('dialog', { name: 'تعديل المهمة' })).toBeVisible();
});

test('favorites on the rail (800px): icons with a tip, and on the phone inside the drawer', async ({ page, request }) => {
  const code = await freshPersonWithHabit(page, request);
  await open(page, `/habits/${code}`, 1440);
  await page.getByRole('button', { name: 'إضافة إلى المفضلة', exact: true }).click();
  const side = page.locator('.sidebar');
  await expect(side.getByRole('list', { name: 'المفضلة' })).toBeVisible();

  await open(page, `/habits/${code}`, 800);
  const link = page.locator('.sidebar').getByRole('list', { name: 'المفضلة' }).getByRole('link');
  await expect(link).toHaveCount(1);
  await expect(link.first()).toHaveAttribute('title', /.+/);

  await open(page, '/', 390);
  await page.getByRole('button', { name: 'اختصارات', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'اختصارات سريعة' });
  await expect(drawer.getByRole('heading', { name: 'المفضلة' })).toBeVisible();
  await expect(drawer.getByRole('link', { name: /./ })).toHaveCount(6);
});

test('shots at 390, 1440 and 1920 in both schemes; no serious axe violation, no sideways scroll', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough for the shots');
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 1440, 1920]) {
      for (const [name, path] of [['home', '/'], ['tasks', '/tasks'], ['calendar', '/calendar']] as const) {
        await open(page, path, width, scheme);
        await expectNoSeriousA11y(page);
        await expectNoHorizontalScroll(page);
        await shot(page, `${name}-${width}-${scheme}`);
      }
    }
  }
});
