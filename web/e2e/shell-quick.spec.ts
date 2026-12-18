import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';

import { pairFreshUser } from './account';
import { expectNoSeriousA11y } from './a11y';
import { expect, riyadhToday, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// V2-P1 (D-158 م1, م2, م6), V3-02 (D-171, D-172): the full-width shell, «جديد» in the top bar (the quick-action rail and
// the floating quick button are gone) and the favorites in the side panel (ten, then «عرض الكل (n)» for up to fifty).
// The sizes are set with setViewportSize (the config has the 1280 and 390 projects only). The shots at 390,
// 1440 and 1920 in both schemes are read by the design review.

// The favorites follow the person across devices (V2-P8): what one test changes is kept on the server for that
// person. So every test that changes them, or counts them from the default, is a brand-new person of its own,
// never the shared owner.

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
}

/** What the zones take: the side panel (or the rail, or nothing under 640px), and the main column with its padding. */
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
    };
  });
}

test('fills the width at 390, 1440, 1920', async ({ paired: page }) => {
  for (const width of [390, 1440, 1920]) {
    await open(page, '/', width);
    const f = await frame(page);
    // what is left of the window after the side panel and the main column is at most the two paddings:
    // nothing is held back by a maximum width
    expect(f.viewport - f.main - f.sidebar, `at ${width}: ${JSON.stringify(f)}`).toBeLessThanOrEqual(2 * f.padding);
    expect(f.padding, `the side padding at ${width}`).toBe(width < 640 ? 16 : 20);
    await expectNoHorizontalScroll(page);
  }
});

// The pages the lead named: the main column takes everything the side panel leaves.
const MAIN_PAGES = ['/', '/day', '/calendar', '/habits', '/tasks', '/goals', '/review', '/focus', '/breath', '/settings'];

test('every main page fills the width at 1440 and 1920', async ({ paired: page }) => {
  for (const width of [1440, 1920]) {
    for (const path of MAIN_PAGES) {
      await open(page, path, width);
      const f = await frame(page);
      expect(f.main, `${path} at ${width}: ${JSON.stringify(f)}`).toBeGreaterThanOrEqual(f.viewport - f.sidebar - 2 * f.padding - 4);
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

test('no quick rail and no key chip: «جديد» is a button in the top bar, with a menu of three', async ({ page, request }) => {
  await pairFreshUser(page, request);
  await open(page, '/', 1440);
  await expect(page.getByRole('complementary', { name: 'اختصارات سريعة' })).toHaveCount(0);
  await expect(page.locator('.quick-rail, .quick-fab, kbd, [aria-keyshortcuts]')).toHaveCount(0);
  const header = page.getByRole('banner');
  const button = header.getByRole('button', { name: 'جديد' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(page.getByRole('menuitem')).toHaveText(['مهمة', 'موعد', 'تسجيل عادة']);
  await expectNoSeriousA11y(page);
  await expectTargets44(page);
  await shot(page, 'new-menu-1440');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('«مهمة» in «جديد» opens the task form with the title focused; «موعد» opens the calendar sheet', async ({ paired: page }) => {
  await open(page, '/', 1440);
  const header = page.getByRole('banner');
  await header.getByRole('button', { name: 'جديد' }).click();
  await page.getByRole('menuitem', { name: 'مهمة', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'مهمة جديدة' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'العنوان' })).toBeFocused();
  await dialog.getByRole('button', { name: 'إلغاء' }).click();
  await expect(dialog).toBeHidden();

  await header.getByRole('button', { name: 'جديد' }).click();
  await page.getByRole('menuitem', { name: 'موعد' }).click();
  await expect(page).toHaveURL(/\/calendar\?.*new=event/);
  // the appointment dialog opens with its fields, on today's date, and the focus moves into it
  const appointment = page.getByRole('dialog', { name: 'جديد' });
  await expect(appointment).toBeVisible();
  // the first control of the dialog takes the focus: the chosen kind («النوع»), which here is the appointment
  await expect(appointment.getByRole('radio', { name: 'موعد', checked: true })).toBeFocused();
  await expect(appointment.getByRole('textbox', { name: 'العنوان' })).toBeVisible();
  await expect(appointment.getByRole('textbox', { name: 'اليوم', exact: true })).toHaveValue(riyadhToday());
  for (const field of ['يبدأ', 'ينتهي']) await expect(appointment.getByLabel(field, { exact: true })).toBeVisible();
  // Escape closes it, and the focus goes back to «جديد» (the opener that stays in the bar), not to the page's top
  await page.keyboard.press('Escape');
  await expect(appointment).toBeHidden();
  await expect(header.getByRole('button', { name: 'جديد' })).toBeFocused();
});

test('at 390 and 900 there is one round floating button at most, the quick log in the bottom bar, and no «اختصارات»', async ({ page, request }) => {
  await pairFreshUser(page, request);
  for (const width of [390, 900]) {
    await open(page, '/', width);
    await expect(page.getByRole('button', { name: 'اختصارات', exact: true })).toHaveCount(0);
    await expect(page.locator('.quick-fab, .quick-rail')).toHaveCount(0);
    if (width < 640) {
      const plus = page.locator('.bar-plus');
      await expect(plus).toHaveCount(1);
      await expect(plus).toHaveAttribute('aria-label', 'إضافة سريعة');
      const bar = await page.locator('.bottom-bar').boundingBox();
      const button = await plus.boundingBox();
      expect(button?.width).toBe(button?.height);
      // round (the radius is half its side) and beside the tabs, never over them
      const radius = await plus.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
      expect(radius === '50%' || parseFloat(radius) >= (button?.width ?? 0) / 2, `round: ${radius}`).toBe(true);
      const tabs = await page.locator('.bar-tabs').boundingBox();
      const apart = (button?.x ?? 0) >= (tabs?.x ?? 0) + (tabs?.width ?? 0) - 1 || (button?.x ?? 0) + (button?.width ?? 0) <= (tabs?.x ?? 0) + 1;
      expect(apart, 'the button and the tabs do not overlap').toBe(true);
      expect((button?.y ?? 0) + (button?.height ?? 0), 'the round button sits inside the bar').toBeLessThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
      await expectTargets44(page);
      await plus.click();
      // the three quick adds of the prototype
      await expect(page.getByRole('menuitem')).toHaveText(['مهمة', 'موعد', 'تسجيل عادة']);
      // the menu opens over the button and stays inside the screen
      const menuBox = await page.getByRole('menu').boundingBox();
      expect((menuBox?.y ?? 0) + (menuBox?.height ?? 0), 'the menu is above the button').toBeLessThanOrEqual((button?.y ?? 0) + 1);
      expect(menuBox?.x ?? -1).toBeGreaterThanOrEqual(0);
      await page.getByRole('menuitem', { name: 'تسجيل عادة' }).click();
      await expect(page.getByRole('dialog', { name: 'تسجيل عادة' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(plus).toBeFocused();
    } else {
      await expect(page.locator('.bar-plus')).toHaveCount(0);
    }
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

test('favorites on the rail (800px): one star with the count that opens the sheet; Escape returns the focus', async ({ page, request }) => {
  const code = await freshPersonWithHabit(page, request);
  await open(page, `/habits/${code}`, 1440);
  await page.getByRole('button', { name: 'إضافة إلى المفضلة', exact: true }).click();
  const side = page.locator('.sidebar');
  await expect(side.getByRole('list', { name: 'المفضلة' })).toBeVisible();

  await open(page, `/habits/${code}`, 800);
  const star = page.locator('.sidebar').getByRole('button', { name: 'المفضلة (1)' });
  await expect(star).toBeVisible();
  await star.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'المفضلة (1)' });
  await expect(sheet.getByRole('link')).toHaveCount(1);
  await expect(sheet.getByRole('link').first()).toHaveAttribute('href', `/habits/${code}`);
  await expectNoSeriousA11y(page);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(star).toBeFocused();
});

test('1440x900 with fifty favorites: ten in the side panel and «عرض الكل (50)», and the pinned settings link whole in the window', async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one project is enough');
  await pairFreshUser(page, request);
  const refreshed = await page.request.post('/v1/auth/refresh', { data: {} });
  expect(refreshed.ok(), 'POST /v1/auth/refresh').toBe(true);
  const { access_token: token } = (await refreshed.json()) as { access_token: string };
  const value = Array.from({ length: 50 }, (_, i) => ({ kind: 'task', id: `t${i + 1}`, title: `مهمة مفضلة ${i + 1}` }));
  const sent = await page.request.post('/v1/events', {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      events: [{ id: randomUUID(), type: 'prefs_saved', occurred_at: new Date().toISOString(), tz: 'Asia/Riyadh', payload: { key: 'favorites', value } }],
    },
  });
  expect(sent.ok(), 'POST /v1/events (fifty favorites)').toBe(true);
  await open(page, '/', 1440);
  const side = page.locator('.sidebar');
  await expect(side.getByRole('button', { name: /^عرض الكل/ })).toContainText('50');
  await expect(side.getByRole('list', { name: 'المفضلة' }).getByRole('link')).toHaveCount(10);
  const settings = side.getByRole('link', { name: 'الإعدادات' });
  await expect(settings).toBeVisible();
  await expect(settings).toBeInViewport({ ratio: 1 });
  const box = await settings.boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0), 'the settings link ends inside a 900px window').toBeLessThanOrEqual(900);
  expect(box?.y ?? -1, 'and starts inside it').toBeGreaterThanOrEqual(0);
  // nothing of the panel is cut: the list that grew did not push the foot out
  const cut = await side.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(cut, 'the panel is not cut').toBeLessThanOrEqual(1);
  await shot(page, 'favorites-fifty-1440');
});

test('favorites on a phone (390): a star in the header capsule opens the same sheet; each row leads to its page; Escape returns the focus', async ({ page, request }) => {
  const code = await freshPersonWithHabit(page, request);
  await open(page, `/habits/${code}`, 390);
  await page.getByRole('button', { name: 'إضافة إلى المفضلة', exact: true }).click();
  await expect(page.getByRole('button', { name: 'إزالة من المفضلة', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await open(page, '/', 390);
  const entry = page.locator('.phone-capsule').getByRole('button', { name: 'المفضلة' });
  await expect(entry).toBeVisible();
  await expectTargets44(page);
  await expectNoHorizontalScroll(page);
  await entry.focus();
  await page.keyboard.press('Enter');
  const sheet = page.getByRole('dialog', { name: 'المفضلة (1)' });
  await expect(sheet.getByRole('link')).toHaveCount(1);
  await expect(sheet.getByRole('link').first()).toHaveAttribute('href', `/habits/${code}`);
  await expectNoSeriousA11y(page);
  await shot(page, 'favorites-sheet-390');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(entry).toBeFocused();
  await entry.click();
  await page.getByRole('dialog', { name: 'المفضلة (1)' }).getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/habits/${code}$`));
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
