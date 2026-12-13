import type { Page } from '@playwright/test';

import { expectNoSeriousA11y, settleAnimations } from './a11y';
import { expect, riyadhToday, test, type Api } from './fixtures';
import { expectLayerFits, expectNoHorizontalScroll, shot } from './shots';

// The home board against the real server (V2-P2): the first screen holds the indicators, today's tasks and today's
// habits without scrolling; the grid fills the width with no gap at the sides; a phone gets the compact switch.

const unique = (projectName: string, what: string): string => `${what} ${projectName} ${Date.now().toString(36)}`;

/** Two tasks for the day, so the card has rows to measure. */
async function seedTasks(api: Api, projectName: string): Promise<void> {
  await api.send('POST', '/v1/tasks', { title: unique(projectName, 'مهمة اليوم'), due_day: riyadhToday() });
  await api.send('POST', '/v1/tasks', { title: unique(projectName, 'مهمة ثانية'), due_day: riyadhToday() });
}

async function openBoard(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('.home-grid')).toBeVisible();
  await expect(page.getByRole('region', { name: 'العادات المستحقة' })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await settleAnimations(page);
}

/** How many of `selector` there are, and the bottom edge of the last of the first `upTo` of them (all by default). */
const bottomOf = (page: Page, selector: string, upTo = Infinity): Promise<{ count: number; bottom: number }> =>
  page.evaluate(
    ([sel, limit]) => {
      const all = [...document.querySelectorAll<HTMLElement>(sel as string)];
      const el = all[Math.min(all.length, limit as number) - 1];
      return { count: all.length, bottom: el ? el.getBoundingClientRect().bottom : -1 };
    },
    [selector, upTo] as const,
  );

test.describe('1440 by 900', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('home first screen ends above the fold at 1440x900', async ({ paired: page, api, projectName }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    await seedTasks(api, projectName);
    await openBoard(page);
    await expect(page.locator('.home-task').first()).toBeVisible();

    // The two Playwright projects and the specs before this one share one person, so the day may hold more habits
    // than the seeded four: the first six (three lines of two) are the ones the first screen is promised for.
    const strip = await bottomOf(page, '.home-strip');
    const tasks = await bottomOf(page, '.home-tasks .home-task');
    const habits = await bottomOf(page, '.home-habits .habit-row', 6);
    // not vacuous: there is something to measure in each of the three
    expect(strip.count, 'the strip is drawn').toBe(1);
    expect(tasks.count, 'today tasks are drawn').toBeGreaterThan(0);
    expect(habits.count, 'today habits are drawn').toBeGreaterThan(0);
    expect(strip.bottom, 'the strip ends above the fold').toBeLessThanOrEqual(900);
    expect(tasks.bottom, 'the last task row ends above the fold').toBeLessThanOrEqual(900);
    expect(habits.bottom, 'the last of the first six habits ends above the fold').toBeLessThanOrEqual(900);
    expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
    await expectNoHorizontalScroll(page);
    await shot(page, 'home-board-1440');
  });
});

test.describe('1920 by 1080', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('home fills the width at 1920', async ({ paired: page, api, projectName }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    await seedTasks(api, projectName);
    await openBoard(page);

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
        mainLeft: box.left,
        mainRight: box.right,
        pad: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
        gridLeft: grid.left,
        gridRight: grid.right,
        cells,
      };
    });
    // the content area reaches the window edge (the side panel is at the other end, 300px at most), and the grid is
    // all of it but its own padding
    expect(Math.min(m.mainLeft, m.view - m.mainRight), 'the content area stops short of the window edge').toBeLessThanOrEqual(1);
    expect(m.mainRight - m.mainLeft, 'the content area is narrower than the window less the side panel').toBeGreaterThanOrEqual(m.view - 300);
    expect(Math.abs(m.gridRight - m.gridLeft - (m.mainRight - m.mainLeft - m.pad)), 'the grid is narrower than the content area').toBeLessThanOrEqual(1);
    // every row but the last is whole: its cards start at one edge of the grid and end at the other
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
    // tasks and habits share the second row
    expect(full[1]?.[1].map((c) => c.id)).toEqual(expect.arrayContaining(['tasks', 'habits']));
    await expectNoHorizontalScroll(page);
    await shot(page, 'home-board-1920');
  });
});

test.describe('a phone', () => {
  test('home at 390: the indicators and the tasks come first, and «مضغوطة» (kept on the device) brings the habits into the first screen', async ({
    paired: page,
    api,
    projectName,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'a phone size: the mobile project');
    await seedTasks(api, projectName);
    await openBoard(page);
    const order = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.home-grid > .home-cell')].map((c) => c.dataset.card));
    expect(order.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
    await expectNoHorizontalScroll(page);
    await shot(page, 'home-board-390');

    await page.getByRole('button', { name: 'تخصيص' }).click();
    const sheet = page.getByRole('dialog', { name: 'تخصيص الرئيسية' });
    await sheet.getByRole('radio', { name: 'مضغوطة' }).click();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await shot(page, 'home-board-390-compact');
    // the first habit row is whole inside the window, and its check (the first 44px) is above the tab bar that floats
    // over the foot of the window (about 76px); the day may be closed, which puts a line more in the head
    const row = await page.locator('.home-habits .habit-row').first().boundingBox();
    expect(row, 'a habit row is drawn').not.toBeNull();
    expect((row?.y ?? 0) + (row?.height ?? 0), 'the first habit row is whole in the first screen').toBeLessThanOrEqual(844);
    expect((row?.y ?? 0) + 44, 'the check of the first habit is above the tab bar').toBeLessThanOrEqual(844 - 76);
    await expectNoHorizontalScroll(page);

    // kept on the device: a reload keeps it
    await page.reload();
    await expect(page.locator('.home-board[data-compact="true"]')).toBeVisible();
    await page.getByRole('button', { name: 'تخصيص' }).click();
    await page.getByRole('dialog', { name: 'تخصيص الرئيسية' }).getByRole('radio', { name: 'مريحة' }).click();
    await expect(page.locator('.home-board[data-compact="false"]')).toBeVisible();
  });
});

test('home: the board and its customize sheet have no serious violation, in the light scheme and in the dark one', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile-webkit', 'one engine is enough');
  await openBoard(page);
  await expectNoSeriousA11y(page);
  await page.getByRole('button', { name: 'تخصيص' }).click();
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
  await page.getByRole('button', { name: 'تخصيص' }).click();
  await expect(sheet).toBeVisible();
  await expectLayerFits(page);
  await expectNoSeriousA11y(page);
  await shot(page, `home-board-sheet-${other}`);
});
