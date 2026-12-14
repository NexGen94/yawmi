import type { APIRequestContext, Page } from '@playwright/test';

import { pairFreshUser } from './account';
import { expectNoSeriousA11y, settleAnimations } from './a11y';
import { expect, riyadhToday, test } from './fixtures';
import { expectLayerFits, expectNoHorizontalScroll, shot } from './shots';

// The home board against the real server (V2-P2). Every test here is a brand-new person with the habits and tasks the
// test gives it, so what other specs left on the shared owner's day (more habits, more tasks) never moves a number: the
// first screen holds the indicators, today's tasks and every habit row that is drawn, without scrolling; the grid fills
// the width with no gap at the sides; a phone gets the compact switch and a flat list of habits.

type Anchor = 'after_wake' | 'free' | 'before_sleep';

/** `k` habits in each of the three groups. */
const even = (k: number): Record<Anchor, number> => ({ after_wake: k, free: k, before_sleep: k });

/** A new person, paired in this page, with the given number of habits in each group and `tasks` tasks for today. The page's
 *  clock is held at 13:00 in Riyadh, so «الآن» is always «خلال اليوم» and a run at night or in the morning draws the
 *  same board. */
async function freshBoard(
  page: Page,
  request: APIRequestContext,
  seed: { groups: Record<Anchor, number>; tasks: number; firstTitle?: string },
): Promise<void> {
  await pairFreshUser(page, request);
  const refreshed = await page.request.post('/v1/auth/refresh', { data: {} });
  expect(refreshed.ok(), 'POST /v1/auth/refresh').toBe(true);
  const { access_token: token } = (await refreshed.json()) as { access_token: string };
  const send = async (path: string, data: unknown): Promise<void> => {
    const res = await page.request.post(path, { data, headers: { Authorization: `Bearer ${token}` } });
    expect(res.ok(), `POST ${path}`).toBe(true);
  };
  for (const anchor of ['after_wake', 'free', 'before_sleep'] as const) {
    for (let i = 1; i <= seed.groups[anchor]; i += 1) {
      await send('/v1/habits', {
        title_ar: anchor === 'free' && i === 1 && seed.firstTitle ? seed.firstTitle : `عادة ${anchor.replace('_', ' ')} ${i}`,
        kind: 'boolean',
        unit: '',
        period: 'day',
        target_per_period: 1,
        schedule_kind: 'every_day',
        anchor,
        polarity: 'build',
      });
    }
  }
  for (let i = 1; i <= seed.tasks; i += 1) await send('/v1/tasks', { title: `مهمة اليوم ${i}`, due_day: riyadhToday() });
  await page.clock.setFixedTime(new Date(`${riyadhToday()}T10:00:00Z`));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('.home-grid')).toBeVisible();
  await expect(page.getByRole('region', { name: 'العادات المستحقة' })).toBeVisible();
  await expect(page.locator('.home-task').first()).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await settleAnimations(page);
}

/** The bottom edge of the last element of `selector`, and how many there are. */
const lastBottom = (page: Page, selector: string): Promise<{ count: number; bottom: number }> =>
  page.evaluate((sel) => {
    const all = [...document.querySelectorAll<HTMLElement>(sel)];
    const last = all[all.length - 1];
    return { count: all.length, bottom: last ? last.getBoundingClientRect().bottom : -1 };
  }, selector);

/** A shot in the light scheme and one in the dark one (the evidence folder is `YAWMI_SHOTS_DIR`). */
async function shotBothSchemes(page: Page, name: string): Promise<void> {
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, `${name}-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, `${name}-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
}

test.describe('1440 by 900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a long habit title stays on one line in the home card, so its row keeps within 72px', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    const long = 'عادة باسم طويل جداً يتجاوز عرض العمود في بطاقة العادات على الرئيسية ولا يجوز أن يلتف إلى سطر ثانٍ أبداً';
    await freshBoard(page, request, { groups: { after_wake: 0, free: 3, before_sleep: 0 }, tasks: 1, firstTitle: long });
    const row = page.locator('.home-habits .habit-row', { hasText: long.slice(0, 20) });
    await expect(row).toHaveCount(1);
    expect((await row.boundingBox())?.height ?? Infinity, 'the row of the long title is at most 72px').toBeLessThanOrEqual(72);
    const label = row.locator('.check-label');
    // one line, cut: the text is wider than its box and the box is one line tall
    const fit = await label.evaluate((el) => ({ cut: el.scrollWidth > el.clientWidth, lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight) }));
    expect(fit.cut, 'the long title is cut with an ellipsis').toBe(true);
    expect(fit.lines, 'the long title is one line').toBeLessThan(1.5);
    // the whole title is still the button's name
    await expect(row.getByRole('button', { name: new RegExp(long.slice(0, 30)) })).toHaveCount(1);
  });

  test('the habits page keeps the title wide in its cards (no second column from the row areas)', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    await freshBoard(page, request, { groups: even(1), tasks: 1 });
    await page.goto('/habits');
    await expect(page.locator('.habits-card .habit-row').first()).toBeVisible();
    await expect(page.locator('main .skeleton')).toHaveCount(0);
    const widths = await page.locator('.habits-card .habit-row .check-text').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
    expect(widths.length, 'title boxes are measured').toBeGreaterThan(0);
    for (const w of widths) expect(w, 'a habit title box on /habits at 1440 is at least 370px wide').toBeGreaterThanOrEqual(370);
  });

  test('home first screen ends above the fold at 1440x900', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    // 17 habits, 10 rows drawn in two columns: tall enough that the card folds the two groups that are not «الآن»
    await freshBoard(page, request, { groups: { after_wake: 7, free: 3, before_sleep: 7 }, tasks: 8 });

    await shotBothSchemes(page, 'home-board-1440');
    const strip = await lastBottom(page, '.home-strip');
    const tasks = await lastBottom(page, '.home-tasks .home-task');
    const habits = await lastBottom(page, '.home-habits .habit-row');
    // not vacuous: there is something to measure in each of the three
    expect(strip.count, 'the strip is drawn').toBe(1);
    expect(tasks.count, 'today tasks are drawn').toBe(6);
    expect(habits.count, 'the habits of the current group are drawn').toBe(3);
    expect(strip.bottom, 'the strip ends above the fold').toBeLessThanOrEqual(900);
    expect(tasks.bottom, 'the last task row ends above the fold').toBeLessThanOrEqual(900);
    expect(habits.bottom, 'the last visible habit row ends above the fold').toBeLessThanOrEqual(900);
    // V2-P5: a habit row is one or two lines (ring, title and «تخطي/التفاصيل» on one line), at most 72px tall
    const rowHeights = await page.locator('.home-habits .habit-row').evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().height));
    expect(rowHeights.length, 'habit rows are measured').toBe(3);
    for (const h of rowHeights) expect(h, 'a habit row is at most 72px tall at 1440').toBeLessThanOrEqual(72);
    // the other two groups are folded, each with its count, and the whole list is one link away
    const folds = page.locator('.group-fold-btn');
    await expect(folds).toHaveCount(2);
    await expect(folds.first()).toHaveAttribute('aria-expanded', 'false');
    // the fold line itself is above the fold too: the person sees that more is one tap away
    const lastFold = await folds.last().boundingBox();
    expect(lastFold, 'the last fold button is drawn').not.toBeNull();
    expect((lastFold?.y ?? 0) + (lastFold?.height ?? 0), 'the last fold button ends above the fold').toBeLessThanOrEqual(900);
    await expect(page.getByRole('region', { name: 'العادات المستحقة' }).getByRole('link', { name: 'عرض الكل' })).toHaveAttribute('href', '/habits');
    await expectNoHorizontalScroll(page);

    // opening a folded group draws its rows in place, and closing it takes them away
    await folds.first().click();
    await expect(folds.first()).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.home-habits .habit-row')).toHaveCount(10);
    await folds.first().click();
    await expect(page.locator('.home-habits .habit-row')).toHaveCount(3);
  });

  test('«مضغوطة» is a phone setting: on a desk it cuts no task row and keeps the strip as it is', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    await freshBoard(page, request, { groups: even(2), tasks: 8 });
    const columns = (): Promise<string> => page.locator('.strip-tiles').evaluate((el) => getComputedStyle(el).gridTemplateColumns);
    const before = await columns();
    await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
    await page.getByRole('dialog', { name: 'تخصيص الرئيسية' }).getByRole('radio', { name: 'مضغوطة' }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.home-board[data-compact="true"]')).toBeVisible();
    await expect(page.locator('.home-task')).toHaveCount(6);
    expect(await columns()).toBe(before);
  });
});

test.describe('1920 by 1080', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('home fills the width at 1920', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    await freshBoard(page, request, { groups: even(3), tasks: 4 });

    const m = await page.evaluate(() => {
      const main = document.querySelector('main') as HTMLElement;
      const style = getComputedStyle(main);
      const grid = (document.querySelector('.home-grid') as HTMLElement).getBoundingClientRect();
      const box = main.getBoundingClientRect();
      const cells = [...document.querySelectorAll<HTMLElement>('.home-grid > .home-cell')].map((c) => {
        const r = c.getBoundingClientRect();
        return { id: c.dataset.card ?? '', left: r.left, right: r.right, top: Math.round(r.top) };
      });
      return {
        view: document.documentElement.clientWidth,
        // the shell has the side panel at one end and the quick rail at the other (D-158): the content is between them
        shell: (document.querySelector('.shell') as HTMLElement).getBoundingClientRect().width,
        side: (document.querySelector('.sidebar') as HTMLElement).getBoundingClientRect().width,
        rail: (document.querySelector('.quick-rail') as HTMLElement | null)?.getBoundingClientRect().width ?? 0,
        mainLeft: box.left,
        mainRight: box.right,
        pad: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
        gridLeft: grid.left,
        gridRight: grid.right,
        cells,
      };
    });
    // the content area is the whole window between the side panel (300px at most) and the quick rail, with no cap of
    // its own, and the grid is all of it but its own padding
    expect(m.side, 'the side panel is wider than 300px').toBeLessThanOrEqual(300);
    expect(Math.abs(m.mainRight - m.mainLeft - (m.shell - m.side - m.rail)), 'the content area does not fill the window between the side panel and the rail').toBeLessThanOrEqual(1);
    expect(Math.abs(m.gridRight - m.gridLeft - (m.mainRight - m.mainLeft - m.pad)), 'the grid is narrower than the content area').toBeLessThanOrEqual(1);
    // the first two rows are whole: their cards start at one edge of the grid and end at the other
    const rows = new Map<number, typeof m.cells>();
    for (const cell of m.cells) rows.set(cell.top, [...(rows.get(cell.top) ?? []), cell]);
    const full = [...rows.entries()].sort((a, b) => a[0] - b[0]).slice(0, 2);
    expect(full.length).toBe(2);
    for (const [, cells] of full) {
      const left = Math.min(...cells.map((c) => c.left));
      const right = Math.max(...cells.map((c) => c.right));
      expect(Math.abs(left - m.gridLeft), `a row starts ${Math.round(left - m.gridLeft)}px from the grid edge`).toBeLessThanOrEqual(1);
      expect(Math.abs(right - m.gridRight), `a row ends ${Math.round(m.gridRight - right)}px short of the grid edge`).toBeLessThanOrEqual(1);
    }
    // tasks and habits share the second row, two tracks each
    expect(full[1]?.[1].map((c) => c.id)).toEqual(expect.arrayContaining(['tasks', 'habits']));
    await expectNoHorizontalScroll(page);
    await shotBothSchemes(page, 'home-board-1920');
  });
});

test.describe('a phone', () => {
  test('home at 390: indicators and tasks come first; «مضغوطة» (kept on the device) makes one flat list with two habit rows above the tab bar', async ({
    page,
    request,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'a phone size: the mobile project');
    await freshBoard(page, request, { groups: even(3), tasks: 5 });
    const order = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.home-grid > .home-cell')].map((c) => c.dataset.card));
    expect(order.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
    await expect(page.locator('.home-task')).toHaveCount(4);
    await expectNoHorizontalScroll(page);
    await shotBothSchemes(page, 'home-board-390');

    await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'تخصيص الرئيسية' });
    await shot(page, 'home-board-390-sheet');
    await sheet.getByRole('radio', { name: 'مضغوطة' }).click();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.home-task')).toHaveCount(3);
    await settleAnimations(page);

    // the strip is one row of five; the habits are one flat run (the group heads are for the screen reader only) and
    // the first two rows are whole above the tab bar that floats over the foot of the window (about 76px)
    const tops = await page.locator('.strip-tile').evaluateAll((tiles) => tiles.map((t) => Math.round(t.getBoundingClientRect().top)));
    expect(new Set(tops).size, 'the five indicators are on one line').toBe(1);
    const heads = await page.locator('.due-habits .group-head').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(heads.length).toBeGreaterThan(0);
    for (const height of heads) expect(height, 'a group head is out of sight in the flat list').toBeLessThanOrEqual(2);
    const rows = page.locator('.home-habits .habit-row');
    expect(await rows.count()).toBeGreaterThanOrEqual(2);
    for (const i of [0, 1]) {
      const box = await rows.nth(i).boundingBox();
      expect(box, `habit row ${i} is drawn`).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0), `habit row ${i} ends above the tab bar`).toBeLessThanOrEqual(844 - 76);
    }
    await shotBothSchemes(page, 'home-board-390-compact');
    await expectNoHorizontalScroll(page);

    // kept on the device: a reload keeps it
    await page.reload();
    await expect(page.locator('.home-board[data-compact="true"]')).toBeVisible();
    await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
    await page.getByRole('dialog', { name: 'تخصيص الرئيسية' }).getByRole('radio', { name: 'مريحة' }).click();
    await expect(page.locator('.home-board[data-compact="false"]')).toBeVisible();
  });
});

test('home: the board and its customize sheet have no serious violation, in the light scheme and in the dark one', async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile-webkit', 'one engine is enough');
  await freshBoard(page, request, { groups: even(2), tasks: 3 });
  await expectNoSeriousA11y(page);
  await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'تخصيص الرئيسية' });
  await expect(sheet).toBeVisible();
  await expectLayerFits(page);
  await expectNoSeriousA11y(page);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  const scheme = testInfo.project.use.colorScheme ?? 'light';
  const other = scheme === 'dark' ? 'light' : 'dark';
  await page.emulateMedia({ colorScheme: other });
  await expectNoSeriousA11y(page);
  await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
  await expect(sheet).toBeVisible();
  await expectLayerFits(page);
  await expectNoSeriousA11y(page);
  await shot(page, `home-board-sheet-${other}`);
});
