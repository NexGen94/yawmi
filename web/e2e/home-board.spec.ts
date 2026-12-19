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

/** A habit title of the length people write (the prototype's longest). */
const REAL_TITLE = 'تعلّم الإنجليزية 15 دقيقة يومياً';

/** `k` habits in each of the three groups. */
const even = (k: number): Record<Anchor, number> => ({ after_wake: k, free: k, before_sleep: k });

/** A new person, paired in this page, with the given number of habits in each group and `tasks` tasks for today. The page's
 *  clock is held at 13:00 in Riyadh, so «الآن» is always «خلال اليوم» and a run at night or in the morning draws the
 *  same board. `weeklyReview: false` turns the weekly review off, so the board is the same on the day of the review
 *  (its card shows on that day only, HOME.md §5). */
async function freshBoard(
  page: Page,
  request: APIRequestContext,
  seed: {
    groups: Record<Anchor, number>;
    tasks: number;
    firstTitle?: string;
    /** fields that replace the defaults of the first free habit (a counted one, one with an identity line) */
    firstHabit?: Record<string, unknown>;
    timed?: boolean;
    weeklyReview?: boolean;
  },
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
        ...(anchor === 'free' && i === 1 ? seed.firstHabit : {}),
      });
    }
  }
  for (let i = 1; i <= seed.tasks; i += 1) {
    // a timed task has the line «مجدولة HH:MM» under its title (the clock is set to 13:00 in Riyadh below)
    const time = seed.timed ? { due_time: `${String(15 + i).padStart(2, '0')}:00` } : {};
    await send('/v1/tasks', { title: `مهمة اليوم ${i}`, due_day: riyadhToday(), ...time });
  }
  if (seed.weeklyReview !== undefined) {
    const res = await page.request.patch('/v1/settings', { data: { weekly_review_enabled: seed.weeklyReview }, headers: { Authorization: `Bearer ${token}` } });
    expect(res.ok(), 'PATCH /v1/settings').toBe(true);
  }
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

  // D-189 (V3-13): a title wraps to two lines instead of being cut on one; only a title longer than two lines is cut,
  // at the end of the second, and its whole text is on the label and in the button's name.
  test('a long habit title wraps to two lines in the home card, and its row keeps within 72px', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'a desk size: the desktop project');
    const long = 'عادة باسم طويل جداً يتجاوز عرض العمود في بطاقة العادات على الرئيسية فيلتف إلى سطر ثانٍ ولا يُقطع إلا بعده إن طال أكثر من سطرين';
    await freshBoard(page, request, { groups: { after_wake: 0, free: 3, before_sleep: 0 }, tasks: 1, firstTitle: long });
    const row = page.locator('.home-habits .habit-row', { hasText: long.slice(0, 20) });
    await expect(row).toHaveCount(1);
    expect((await row.boundingBox())?.height ?? Infinity, 'the row of the long title is at most 72px').toBeLessThanOrEqual(72);
    const label = row.locator('.check-label');
    // two lines: the box is two lines tall and nothing runs out sideways; past two lines the rest is cut at the end
    const fit = await label.evaluate((el) => ({ wide: el.scrollWidth > el.clientWidth + 1, lines: el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight) }));
    expect(fit.wide, 'the long title does not run out of its box on one line').toBe(false);
    expect(fit.lines, 'the long title is two lines').toBeGreaterThan(1.5);
    expect(fit.lines, 'the long title is two lines').toBeLessThan(2.5);
    // V3-13: the whole title is on the label itself
    await expect(label).toHaveAttribute('title', long);
    // the whole title is still the button's name
    await expect(row.getByRole('button', { name: long, exact: true })).toHaveCount(1);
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
    await freshBoard(page, request, { groups: { after_wake: 7, free: 3, before_sleep: 7 }, tasks: 8, firstTitle: REAL_TITLE });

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
    // V3-04 (acceptance 1): a title of the length people write is whole, not cut
    await expectWholeHabitTitles(page);
    await expectNoHorizontalScroll(page);
    // V3-04 round 1: the tasks and the habits share their row about 38/62, as in the prototype
    const split = await page.evaluate(() => {
      const width = (sel: string): number => (document.querySelector(sel) as HTMLElement).getBoundingClientRect().width;
      return width('.home-cell.home-card-tasks') / (width('.home-cell.home-card-tasks') + width('.home-cell.home-card-habits'));
    });
    expect(split, 'the tasks take about 38% of the row they share with the habits').toBeGreaterThan(0.34);
    expect(split, 'the tasks take about 38% of the row they share with the habits').toBeLessThan(0.42);
    await expectWholeKpiFigures(page);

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
    const columns = (): Promise<string> => page.locator('.kpis').evaluate((el) => getComputedStyle(el).gridTemplateColumns);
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
    // the weekly review is off: on its day its card would take the place beside the goals (isReviewDay)
    await freshBoard(page, request, { groups: even(3), tasks: 4, weeklyReview: false });
    await expect(page.getByRole('region', { name: 'مراجعة الأسبوع' })).toHaveCount(0);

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
        // the shell has the side panel at one end (D-171: the quick rail is gone): the content is the rest
        shell: (document.querySelector('.shell') as HTMLElement).getBoundingClientRect().width,
        side: (document.querySelector('.sidebar') as HTMLElement).getBoundingClientRect().width,
        mainLeft: box.left,
        mainRight: box.right,
        pad: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
        gridLeft: grid.left,
        gridRight: grid.right,
        cells,
      };
    });
    // the content area is the whole window beside the side panel (300px at most), with no cap of
    // its own, and the grid is all of it but its own padding
    expect(m.side, 'the side panel is wider than 300px').toBeLessThanOrEqual(300);
    expect(Math.abs(m.mainRight - m.mainLeft - (m.shell - m.side)), 'the content area does not fill the window beside the side panel').toBeLessThanOrEqual(1);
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
    // tasks and habits share the second row
    expect(full[1]?.[1].map((c) => c.id)).toEqual(expect.arrayContaining(['tasks', 'habits']));
    // V3-04 round 1: the plan and the goals share the next row and fill it (they took half of it)
    const plan = m.cells.find((c) => c.id === 'plan');
    const goals = m.cells.find((c) => c.id === 'goals');
    expect(plan?.top, 'the plan and the goals are on one row').toBe(goals?.top);
    const pair = [plan, goals].filter((c) => c !== undefined);
    expect(pair).toHaveLength(2);
    expect(Math.abs(Math.min(...pair.map((c) => c.left)) - m.gridLeft), 'the plan and goals row starts at the grid edge').toBeLessThanOrEqual(1);
    expect(Math.abs(Math.max(...pair.map((c) => c.right)) - m.gridRight), 'the plan and goals row ends at the grid edge').toBeLessThanOrEqual(1);
    await expectNoHorizontalScroll(page);
    await shotBothSchemes(page, 'home-board-1920');
  });
});

/** Each number of the strip is whole: no figure is cut with an ellipsis (V3-04 round 1, «0 من 50 د» at 640 and 800). */
async function expectWholeKpiFigures(page: Page): Promise<void> {
  const cut = await page
    .locator('.kpi-figure')
    .evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0 && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
  expect(cut, 'no figure of the strip is cut').toEqual([]);
}

for (const width of [640, 800]) {
  test.describe(`${width} by 900`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`home at ${width}: every number of the strip is whole`, async ({ page, request }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'a tablet size: the desktop project');
      await freshBoard(page, request, { groups: even(1), tasks: 3 });
      await expect(page.getByRole('list', { name: 'المؤشرات' }).getByRole('link')).toHaveCount(5);
      await expectWholeKpiFigures(page);
      await expectNoHorizontalScroll(page);
      await shot(page, `home-board-${width}`);
    });
  });
}

/** Each habit title drawn on the home card is whole: no title is cut (the seeds hold one of the length of the
 *  prototype's, REAL_TITLE; a title past the width of the card is cut with an ellipsis, as the first test checks). */
async function expectWholeHabitTitles(page: Page): Promise<void> {
  const cut = await page
    .locator('.home-habits .habit-row .check-label')
    .evaluateAll((els) => els.filter((el) => el.getClientRects().length > 0 && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
  expect(cut, 'no habit title is cut').toEqual([]);
}

test.describe('a phone', () => {
  // V3-04 (acceptance 1 and §8): on 390x844 the tasks (three, then «عرض الكل») end above 748px and the habits card starts
  // in the first screen; «مضغوطة» (kept on the device) keeps two tasks, and the tasks and three habit rows end above 748px.
  test('home at 390: indicators and tasks come first; «مضغوطة» (kept on the device) makes one flat list with the habits in the first screen', async ({
    page,
    request,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'a phone size: the mobile project');
    // the tasks are timed: the line «مجدولة HH:MM» under each title must not make a row taller than a plain one
    await freshBoard(page, request, { groups: even(3), tasks: 5, timed: true, firstTitle: REAL_TITLE });
    const order = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.home-grid > .home-cell')].map((c) => c.dataset.card));
    expect(order.slice(0, 3)).toEqual(['indicators', 'tasks', 'habits']);
    await expect(page.locator('.home-task')).toHaveCount(3);
    await expect(page.getByRole('region', { name: 'مهام اليوم' }).getByRole('link', { name: 'عرض الكل (5)' })).toHaveAttribute('href', '/tasks');
    // the five indicators are links of at least 44x44 with a name, on one line
    const tiles = page.getByRole('list', { name: 'المؤشرات' }).getByRole('link');
    await expect(tiles).toHaveCount(5);
    for (const box of await tiles.evaluateAll((els) => els.map((el) => ({ w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height, name: el.getAttribute('aria-label') ?? '' })))) {
      expect(box.w, `${box.name} is at least 44px wide`).toBeGreaterThanOrEqual(44);
      expect(box.h, `${box.name} is at least 44px tall`).toBeGreaterThanOrEqual(44);
      expect(box.name.length, 'each indicator has a name').toBeGreaterThan(3);
    }
    const tasksEnd = await lastBottom(page, '.home-tasks');
    expect(tasksEnd.bottom, 'the tasks card ends above 748px').toBeLessThanOrEqual(748);
    const habitsTop = await page.getByRole('region', { name: 'العادات المستحقة' }).boundingBox();
    expect(habitsTop?.y ?? Infinity, 'the habits card starts in the first screen').toBeLessThan(748);
    await expectWholeHabitTitles(page);
    await expectNoHorizontalScroll(page);
    await shotBothSchemes(page, 'home-board-390');

    await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'تخصيص الرئيسية' });
    await shot(page, 'home-board-390-sheet');
    await sheet.getByRole('radio', { name: 'مضغوطة' }).click();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.home-task')).toHaveCount(2);
    await settleAnimations(page);

    // the strip is one row of five; the habits are one flat run (the group heads are for the screen reader only) and
    // the tasks and the first three rows are whole above 748px, clear of the tab bar that floats over the foot of the window
    const tops = await page.locator('.kpi').evaluateAll((tiles) => tiles.map((t) => Math.round(t.getBoundingClientRect().top)));
    expect(new Set(tops).size, 'the five indicators are on one line').toBe(1);
    const heads = await page.locator('.due-habits .group-head').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(heads.length).toBeGreaterThan(0);
    for (const height of heads) expect(height, 'a group head is out of sight in the flat list').toBeLessThanOrEqual(2);
    expect((await lastBottom(page, '.home-tasks')).bottom, 'the compact tasks card ends above 748px').toBeLessThanOrEqual(748);
    const rows = page.locator('.home-habits .habit-row');
    expect(await rows.count()).toBeGreaterThanOrEqual(3);
    for (const i of [0, 1, 2]) {
      const box = await rows.nth(i).boundingBox();
      expect(box, `habit row ${i} is drawn`).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0), `habit row ${i} ends above 748px`).toBeLessThanOrEqual(748);
    }
    await expectWholeHabitTitles(page);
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

/** The order of the cells of the board, as the page draws them. */
const cellOrder = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.home-grid > .home-cell')].map((c) => c.dataset.card ?? ''));

test.describe('V3-04', () => {
  test('a journal that cannot be read leaves today\'s tasks whole (acceptance 2)', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === 'mobile-webkit', 'one engine is enough');
    await page.route('**/v1/journal**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"detail":"e2e"}' }));
    await freshBoard(page, request, { groups: even(1), tasks: 2 });
    const tasks = page.getByRole('region', { name: 'مهام اليوم' });
    await expect(tasks.locator('.home-task')).toHaveCount(2);
    await expect(tasks.getByRole('button', { name: 'إنجاز: مهمة اليوم 1' })).toBeEnabled();
    await expect(tasks.getByText('تعذّر التحميل')).toHaveCount(0);
  });

  test('the cards are reordered with the keyboard and by dragging, and the order stays after a reload (acceptance 3)', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'one size is enough: the desktop project');
    await freshBoard(page, request, { groups: even(1), tasks: 1 });
    const before = await cellOrder(page);
    expect(before.indexOf('plan')).toBeLessThan(before.indexOf('goals'));

    // the keyboard: lift «أهدافي الجارية», move it up one, put it down
    await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'تخصيص الرئيسية' });
    const goalsGrip = sheet.getByRole('button', { name: 'نقل: أهدافي الجارية' });
    await goalsGrip.focus();
    await page.keyboard.press('Space');
    await expect(goalsGrip).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Space');
    await expect(goalsGrip).toHaveAttribute('aria-pressed', 'false');
    await sheet.getByRole('button', { name: 'تم' }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(async () => { const o = await cellOrder(page); return o.indexOf('goals') < o.indexOf('plan'); }).toBe(true);
    await page.reload();
    await expect(page.locator('.home-grid')).toBeVisible();
    await expect.poll(async () => { const o = await cellOrder(page); return o.indexOf('goals') < o.indexOf('plan'); }).toBe(true);

    // the pointer: drag «خطة اليوم» by its grip above «أهدافي الجارية»
    await page.getByRole('button', { name: 'تخصيص الرئيسية', exact: true }).click();
    await expect(sheet).toBeVisible();
    const planGrip = sheet.getByRole('button', { name: 'نقل: خطة اليوم' });
    const from = await planGrip.boundingBox();
    const to = await sheet.getByRole('button', { name: 'نقل: أهدافي الجارية' }).boundingBox();
    expect(from && to, 'both grips are drawn').toBeTruthy();
    if (!from || !to) return;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 - 4, { steps: 8 });
    await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 4 });
    await page.mouse.up();
    await sheet.getByRole('button', { name: 'تم' }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(async () => { const o = await cellOrder(page); return o.indexOf('plan') < o.indexOf('goals'); }).toBe(true);
    await page.reload();
    await expect(page.locator('.home-grid')).toBeVisible();
    await expect.poll(async () => { const o = await cellOrder(page); return o.indexOf('plan') < o.indexOf('goals'); }).toBe(true);
  });

  test('the strip reads the tasks and the minutes of breathing; the last task done says so and keeps the done list (§8)', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name === 'mobile-webkit', 'one engine is enough');
    await freshBoard(page, request, { groups: even(1), tasks: 1 });
    const strip = page.getByRole('list', { name: 'المؤشرات' });
    await expect(strip.getByRole('link', { name: /^المهام: 0 من 1/ })).toHaveAttribute('href', '/tasks');
    await expect(strip.getByRole('link', { name: /^التنفّس والتأمل: .* د، .*بالدقائق/ })).toHaveAttribute('href', '/breath');
    await expect(strip.getByRole('link', { name: /^المزاج: / })).toHaveAttribute('href', '/review?tab=mood');
    await expect(strip.getByText('الصحة')).toHaveCount(0);

    const tasks = page.getByRole('region', { name: 'مهام اليوم' });
    await tasks.getByRole('button', { name: 'إنجاز: مهمة اليوم 1' }).click();
    await expect(tasks.getByText('أُنجزت كل مهام اليوم')).toBeVisible();
    const done = tasks.getByRole('button', { name: 'منجزة اليوم (1)' });
    await expect(done).toBeVisible();
    await done.click();
    await expect(done).toHaveAttribute('aria-expanded', 'true');
    await expect(tasks.getByRole('link', { name: 'مهمة اليوم 1' })).toBeVisible();
    await expect(strip.getByRole('link', { name: /^المهام: 1 من 1/ })).toBeVisible();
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

// D-191 (V3-13): a row with a note under its title has room for it. Where the home card has two columns (640px and up)
// the title wraps to two lines (D-189) and the row keeps within 72px with no note, 86px with the progress note, and
// 106px with an identity line over it (the identity is a line of its own). On a phone the title is not clamped: it
// wraps whole. The review of PR 220 added 768, and a title of one long word, which must not push the page sideways.
test.describe('a long title with a note', () => {
  const long = 'عادة باسم طويل جداً يتجاوز عرض العمود في بطاقة العادات على الرئيسية فيلتف إلى سطر ثانٍ ولا يُقطع إلا بعده إن طال أكثر من سطرين';
  const word = 'ع'.repeat(168);
  const counted = { kind: 'count', unit: 'session', target_per_period: 3 };
  const identity = { ...counted, identity_text: 'أنا من يتعلّم كل يوم' };
  type Case = { name: string; width: number; height: number; title: string; habit?: Record<string, unknown>; noteLines: number; limit: number | null };
  const cases: Case[] = [
    { name: 'a counted habit', width: 1440, height: 900, title: long, habit: counted, noteLines: 1, limit: 86 },
    { name: 'a counted habit with an identity line', width: 1440, height: 900, title: long, habit: identity, noteLines: 2, limit: 106 },
    { name: 'a habit with no note', width: 768, height: 1024, title: long, noteLines: 0, limit: 72 },
    { name: 'a counted habit', width: 768, height: 1024, title: long, habit: counted, noteLines: 1, limit: 86 },
    { name: 'a counted habit with an identity line', width: 768, height: 1024, title: long, habit: identity, noteLines: 2, limit: 106 },
    { name: 'a title of one long word', width: 768, height: 1024, title: word, noteLines: 0, limit: 72 },
    { name: 'a counted habit with an identity line', width: 390, height: 844, title: long, habit: identity, noteLines: 2, limit: null },
    { name: 'a title of one long word', width: 390, height: 844, title: word, noteLines: 0, limit: null },
  ];
  for (const c of cases) {
    test(`at ${c.width}, ${c.name}: the title and its note fit the row`, async ({ page, request }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'sizes are set in the test; one project runs it');
      await page.setViewportSize({ width: c.width, height: c.height });
      await freshBoard(page, request, { groups: { after_wake: 0, free: 3, before_sleep: 0 }, tasks: 1, firstTitle: c.title, firstHabit: c.habit });
      const row = page.locator('.home-habits .habit-row', { hasText: c.title.slice(0, 20) });
      await expect(row).toHaveCount(1);
      const label = row.locator('.check-label');
      await expect(label).toHaveAttribute('title', c.title);
      const note = row.locator('.check-note');
      // every line of the note is drawn (the identity line, then the progress) before the cap is read: a lost line
      // would make the row shorter and pass the cap (review of PR 220)
      if (c.noteLines > 0) await expect(note.last(), 'the progress of the period').toContainText('من 3');
      if (c.habit && 'identity_text' in c.habit) await expect(row.locator('.habit-identity'), 'the identity line').toHaveText(String(c.habit.identity_text));
      // and each line is drawn to be seen, not only present: a line hidden with `visibility: hidden` keeps its text and its
      // height (review 2 of PR 220)
      await expect(label, 'the title is visible').toBeVisible();
      if (c.noteLines > 0) await expect(note.last(), 'the progress line is visible').toBeVisible();
      if (c.habit && 'identity_text' in c.habit) await expect(row.locator('.habit-identity'), 'the identity line is visible').toBeVisible();
      const m = await row.evaluate((el) => {
        const lines = (sel: string): number => {
          const n = el.querySelector<HTMLElement>(sel);
          return n ? n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight) : 0;
        };
        const t = el.querySelector<HTMLElement>('.check-label')!;
        const r = el.getBoundingClientRect();
        return {
          row: r.height,
          title: lines('.check-label'),
          note: lines('.check-note'),
          cut: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1,
          inside: r.right <= innerWidth + 0.5 && r.left >= -0.5 && t.getBoundingClientRect().right <= r.right + 0.5,
          sideways: document.documentElement.scrollWidth > innerWidth,
        };
      });
      testInfo.annotations.push({ type: 'measured', description: `row ${m.row}px, title ${m.title.toFixed(2)} lines, note ${m.note.toFixed(2)} lines` });
      expect(m.sideways, 'the page does not scroll sideways').toBe(false);
      expect(m.inside, 'the title stays inside its row and the window').toBe(true);
      if (c.noteLines > 0) {
        expect(m.note, 'the note draws all its lines').toBeGreaterThan(c.noteLines - 0.5);
        expect(m.note, 'the note keeps its lines').toBeLessThan(c.noteLines + 0.5);
      }
      if (c.limit === null) {
        // a phone: the whole title, wrapped, never clamped or cut (D-191)
        expect(m.title, 'the title wraps past two lines on a phone').toBeGreaterThan(2.5);
        expect(m.cut, 'the title is not cut on a phone').toBe(false);
      } else {
        expect(m.title, 'the title wraps to two lines').toBeGreaterThan(1.5);
        expect(m.title, 'the title is at most two lines').toBeLessThan(2.5);
        expect(m.row, `the row is at most ${c.limit}px`).toBeLessThanOrEqual(c.limit);
      }
    });
  }
  // Review 2 of PR 220: in the two columns at 1440 a row with no note stood beside a row with a note and, stretched to its
  // neighbour, measured 86px and 105.5px (cap 72). Each row keeps its own height.
  for (const [name, habit, limit] of [
    ['the progress note', counted, 86],
    ['an identity line', identity, 106],
  ] as const) {
    test(`at 1440, a row with no note beside a row with ${name} keeps its own height`, async ({ page, request }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'sizes are set in the test; one project runs it');
      await page.setViewportSize({ width: 1440, height: 900 });
      await freshBoard(page, request, { groups: { after_wake: 0, free: 4, before_sleep: 0 }, tasks: 1, firstTitle: long, firstHabit: habit });
      const rows = page.locator('.home-habits .habit-row');
      const noted = rows.filter({ hasText: long.slice(0, 20) });
      await expect(noted).toHaveCount(1);
      await expect(noted.locator('.check-note').last()).toBeVisible();
      const a = await noted.boundingBox();
      if (!a) throw new Error('the row with a note is not drawn');
      // its neighbour: the row with no note in the same grid row (the sort may put the noted habit anywhere)
      let b: { x: number; y: number; width: number; height: number } | null = null;
      for (const row of await rows.all()) {
        if ((await row.locator('.check-note').count()) > 0) continue;
        const box = await row.boundingBox();
        if (box && Math.abs(box.y - a.y) < 1) b = box;
      }
      if (!b) throw new Error('no row with no note shares the line of the row with a note');
      testInfo.annotations.push({ type: 'measured', description: `with a note ${a.height}px, beside it with none ${b.height}px` });
      // side by side: the same grid row, two columns
      expect(Math.abs(a.y - b.y), 'the two rows start on the same line').toBeLessThan(1);
      expect(Math.abs(a.x - b.x), 'the two rows are in two columns').toBeGreaterThan(a.width / 2);
      expect(b.height, 'the row with no note is at most 72px').toBeLessThanOrEqual(72);
      expect(a.height, `the row with ${name} is at most ${limit}px`).toBeLessThanOrEqual(limit);
    });
  }
});
