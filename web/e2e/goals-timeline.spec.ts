import type { APIRequestContext, Locator, Page } from '@playwright/test';

import { pairFreshUser } from './account';
import { expectFocusRing, expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { expect, riyadhToday, test } from './fixtures';
import { collisions, type LabelBox } from './labels';
import { expectActiveChoiceVisible, expectNoDefaultLinks, expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// «الخارطة» of the goals page (V2-P6) against the real server. A brand-new person with the goals this spec gives
// it, dated from today (Riyadh), and the page's clock held at noon of that day, so the bars, the late milestone and
// the line of today fall where they do on any day the suite runs. The desktop project looks at 1440, the phone
// project at 390, each in both schemes.

/** `day` plus `n` calendar days, as an ISO day. */
function plusDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** A new person, paired in this page, with four big goals in two categories, a card and four milestones. */
async function freshPlan(page: Page, request: APIRequestContext): Promise<void> {
  await pairFreshUser(page, request);
  const refreshed = await page.request.post('/v1/auth/refresh', { data: {} });
  expect(refreshed.ok(), 'POST /v1/auth/refresh').toBe(true);
  const { access_token: token } = (await refreshed.json()) as { access_token: string };
  const headers = { Authorization: `Bearer ${token}` };
  const send = async <T>(method: 'post' | 'patch', path: string, data: unknown): Promise<T> => {
    const res = await page.request[method](path, { data, headers });
    expect(res.ok(), `${method.toUpperCase()} ${path}: ${res.status()}`).toBe(true);
    return (await res.json()) as T;
  };
  const today = riyadhToday();
  const goal = async (title: string, track: string, days: number): Promise<string> => {
    const { code } = await send<{ code: string }>('post', '/v1/outcomes', { title, target_date: plusDays(today, days) });
    await send('patch', `/v1/outcomes/${encodeURIComponent(code)}`, { track });
    return code;
  };
  const fitness = await goal('اللياقة البدنية', 'الصحة', 200);
  await goal('النوم الكافي', 'الصحة', 60);
  const promotion = await goal('الترقية في العمل', 'العمل', 400);
  await goal('مراجعة قديمة', 'العمل', -30);
  await send('post', '/v1/cards', { title: 'خطة الجري', outcome_codes: [fitness], target_date: plusDays(today, 120) });
  await send('post', '/v1/milestones', { title: 'فحص اللياقة', outcome_code: fitness, due_date: plusDays(today, 10) });
  await send('post', '/v1/milestones', { title: 'أول سباق', outcome_code: fitness, due_date: plusDays(today, 40), done: true });
  await send('post', '/v1/milestones', { title: 'مقابلة المدير', outcome_code: promotion, due_date: plusDays(today, -3) });
  // seven years on, past the end of the plot: held at its end with a small mark that points on
  await send('post', '/v1/milestones', { title: 'مراجعة بعيدة', outcome_code: promotion, due_date: plusDays(today, 7 * 365) });
  await page.clock.setFixedTime(new Date(`${today}T09:00:00Z`));
}

async function openRoadmap(page: Page, scale?: string): Promise<void> {
  await page.goto(`/goals?view=timeline${scale ? `&scale=${scale}` : ''}`);
  await expect(page.getByRole('heading', { level: 1, name: 'الأهداف' })).toBeVisible();
  await expect(page.getByRole('region', { name: /^الخارطة: / })).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await settleAnimations(page);
}

/** The line of today is drawn and stands in the part of the panel the column of names leaves free (RTL: from the
 *  panel's left edge to the column), as it opens on each scale. */
async function expectTodayInSight(board: Locator): Promise<void> {
  // a vertical line's box has no width (its stroke is not in it), so Playwright never calls it visible: the group
  // with its label is checked for that, and the line for its height and place
  await expect(board.locator('g.rm-today')).toBeVisible();
  const line = board.locator('line.rm-today-line');
  const [at, panel, side] = await Promise.all([line.boundingBox(), board.boundingBox(), board.locator('.rm-side').boundingBox()]);
  expect(at && panel && side, 'the line, the panel and the column are laid out').toBeTruthy();
  expect(at!.height, 'the line runs down the rows').toBeGreaterThan(100);
  expect(at!.x, 'today is not past the panel\'s left edge').toBeGreaterThanOrEqual(panel!.x);
  expect(at!.x + at!.width, 'today is not under the column of names').toBeLessThanOrEqual(side!.x);
}

/** The labels of the axis, as drawn, never run into each other: within each row (the unit labels, their context, the
 *  cycles' numbers) no two boxes overlap, and the label of today overlaps no other text of the axis. */
async function expectLabelsApart(board: Locator, scale: string): Promise<void> {
  const boxes = await board.locator('.rm-axis text, .rm-today-label').evaluateAll((els): LabelBox[] =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { row: el.getAttribute('class') ?? '', text: el.textContent ?? '', left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }),
  );
  expect(boxes.length, `${scale}: the axis has labels`).toBeGreaterThan(0);
  // one expect for all the pairs: the day scale draws some 2300 labels, and an expect a pair held the worker for
  // minutes in one synchronous loop (e2e/labels.ts)
  const met = collisions(boxes).map(([a, b]) => `«${a.text}» and «${b.text}»`);
  expect(met, `${scale}: labels that run into each other`).toEqual([]);
}

/** A shot in the light scheme and one in the dark one, each after the checks of the page sweep (pages.spec.ts):
 *  accessibility, no sideways scroll of the page, no link in the browser's colour, the chosen option in sight,
 *  44 px targets. */
async function checkBothSchemes(page: Page, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await settleAnimations(page);
    await expectNoSeriousA11y(page);
    await expectNoHorizontalScroll(page);
    await expectNoDefaultLinks(page);
    await expectActiveChoiceVisible(page);
    await expectTargets44(page);
    await shot(page, `${name}-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('the roadmap: categories, bars, the scale in the address, the keyboard, both schemes', async ({ page, request, projectName }) => {
  await page.setViewportSize(projectName === 'desktop' ? { width: 1440, height: 900 } : { width: 390, height: 844 });
  await freshPlan(page, request);
  await openRoadmap(page);

  const board = page.getByRole('region', { name: /^الخارطة: / });
  await expect(page.getByRole('radio', { name: 'الخارطة' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: 'شهري' })).toHaveAttribute('aria-checked', 'true');
  await expect(board.locator('.rm-side-group')).toHaveText(['الصحة', 'العمل']);
  await expect(board.locator('[data-goal]')).toHaveCount(5);
  await expect(board.locator('[data-inverted="true"]')).toHaveAttribute('aria-label', /ينتهي قبل بداية الخطة/);
  await expect(board.locator('[data-state="late"]')).toHaveCount(1);
  await expect(board.locator('[data-milestone] .rm-edge')).toHaveCount(1);
  await expect(page.getByRole('table', { name: 'الخارطة جدولاً' }).getByRole('row')).toHaveCount(6);
  await expectTodayInSight(board);
  await expectLabelsApart(board, 'month');
  const size = projectName === 'desktop' ? 1440 : 390;
  await checkBothSchemes(page, `goals-roadmap-${size}`);

  // Every stop of the page's tab order shows a ring, the goals' one stop included.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await expectRingAtEveryTabStop(page, 60)).toBeGreaterThan(0);

  // The other scales, one shot each to look at: labels apart, bars and points legible.
  for (const [label, scale] of [['يومي', 'day'], ['ربعي', 'quarter'], ['سنوي', 'year']] as const) {
    await page.getByRole('radio', { name: label }).click();
    await expect(board).toHaveAttribute('data-scale', scale);
    await settleAnimations(page);
    await expectTodayInSight(board);
    await expectLabelsApart(board, scale);
    await expectNoHorizontalScroll(page);
    await shot(page, `goals-roadmap-${size}-${scale}`);
  }

  // A click on a bar opens its goal.
  await board.locator('[data-goal]').first().click();
  await expect(page).toHaveURL(/\/goals\/G-[0-9a-f]{8}$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/اللياقة البدنية/);
  await page.goBack();
  await expect(board).toBeVisible();

  // The scale is kept in the address and survives a reload.
  await page.getByRole('radio', { name: 'سنوي' }).click();
  await expect(page).toHaveURL(/[?&]scale=year/);
  await expect(page).toHaveURL(/[?&]view=timeline/);
  await page.reload();
  await expect(page.getByRole('radio', { name: 'سنوي' })).toHaveAttribute('aria-checked', 'true');
  await expect(board).toHaveAttribute('data-scale', 'year');

  // Every goal is a Tab stop (D-171): Tab from the scale lands on the first, Tab again on the second, Tab walks to the
  // last; no arrow, Home or End is bound; Enter opens.
  await page.getByRole('radio', { name: 'سنوي' }).focus();
  await page.keyboard.press('Tab');
  await expect(board.locator('[data-goal]').first()).toBeFocused();
  await expectFocusRing(page);
  await page.keyboard.press('Tab');
  await expect(board.locator('[data-goal]').nth(1)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(board.locator('[data-goal]').first()).toBeFocused();
  for (const key of ['ArrowDown', 'End', 'Home']) {
    await page.keyboard.press(key);
    await expect(board.locator('[data-goal]').first()).toBeFocused();
  }
  // the ring of the last row, at the panel's bottom edge, is drawn whole: one shot to look at
  const goals = await board.locator('[data-goal]').count();
  for (let i = 1; i < goals; i++) await page.keyboard.press('Tab');
  await expect(board.locator('[data-goal]').last()).toBeFocused();
  await expectFocusRing(page);
  await shot(page, `goals-roadmap-${size}-focus-last`);
  for (let i = goals - 1; i > 1; i--) await page.keyboard.press('Shift+Tab');
  await expect(board.locator('[data-goal]').nth(1)).toBeFocused();
  await expectFocusRing(page);
  const target = await board.locator('[data-goal]').nth(1).getAttribute('href');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${target}$`));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/خطة الجري/);
});

test('on a phone the panel scrolls by itself and the categories stay at its side', async ({ page, request, projectName }) => {
  test.skip(projectName !== 'mobile', 'the phone layout');
  await freshPlan(page, request);
  await openRoadmap(page, 'day');
  const board = page.getByRole('region', { name: /^الخارطة: / });
  const widths = await board.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(widths.scroll).toBeGreaterThan(widths.client);
  await expectNoHorizontalScroll(page);

  const label = board.locator('.rm-side-group').first();
  const before = await label.boundingBox();
  // to the far end of the plot and back: the names do not move, and the page never scrolls
  await board.evaluate((el) => el.scrollTo({ left: -el.scrollWidth, behavior: 'instant' }));
  await expect.poll(async () => (await label.boundingBox())?.x).toBe(before?.x);
  await expect(label).toBeInViewport();
  await expectNoHorizontalScroll(page);
  await board.evaluate((el) => el.scrollTo({ left: 0, behavior: 'instant' }));
  await expect(label).toBeInViewport();

  // A pointer pressed on a bar does not move the panel under it (only a keyboard focus brings a goal out).
  await openRoadmap(page, 'day');
  const first = board.locator('[data-goal]').first();
  const [panel, line, span] = await Promise.all([board.boundingBox(), board.locator('line.rm-today-line').boundingBox(), first.locator('.rm-span').boundingBox()]);
  const point = { x: Math.round((panel!.x + line!.x) / 2), y: Math.round(span!.y + span!.height / 2) };
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-goal]') === document.querySelector('[data-goal]'), point)).toBe(true);
  const scroll = (): Promise<number> => board.evaluate((el) => Math.round(el.scrollLeft));
  const resting = await scroll();
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await expect(first).toBeFocused();
  expect(await scroll()).toBe(resting);
  await page.mouse.move(5, 5);
  await page.mouse.up();
  expect(await scroll()).toBe(resting);

  // No key pans the axis (D-171): Page Down and Shift with an arrow leave it, and the focus stays on its goal. Tab
  // walks the goals instead, each brought out from under the column of names.
  await openRoadmap(page, 'day');
  await first.focus();
  const start = await scroll();
  await page.keyboard.press('PageDown');
  await page.keyboard.press('Shift+ArrowLeft');
  expect(await scroll()).toBe(start);
  await expect(first).toBeFocused();
  await expectNoHorizontalScroll(page);
});

// V3-13 (D-188): at 390 the column of names is 132px, and a name such as «البطاقة التجريبية الأولى» was cut on one line.
// As V3-00's `.rt-name` does, a name wraps: two lines inside its 44px row, drawn whole, the rows still beside their bars.
test('at 390 the names beside the roadmap wrap inside their rows and are drawn whole', async ({ paired: page, projectName }) => {
  test.skip(projectName !== 'desktop', 'the size is set in the test; one project runs it');
  await page.setViewportSize({ width: 390, height: 844 });
  await openRoadmap(page);
  const names = page.locator('.rm-side-goal > .rm-side-name');
  await expect(names.first()).toBeVisible();
  const seen = await names.evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      const row = (el.parentElement as HTMLElement).getBoundingClientRect();
      return { text: el.textContent ?? '', cutX: el.scrollWidth > el.clientWidth + 1, cutY: el.scrollHeight > el.clientHeight + 1, inRow: box.top >= row.top - 0.5 && box.bottom <= row.bottom + 0.5, row: Math.round(row.height) };
    }),
  );
  expect(seen.length).toBeGreaterThan(0);
  for (const s of seen) {
    expect(s.cutX || s.cutY, `«${s.text}» is drawn whole`).toBe(false);
    expect(s.inRow, `«${s.text}» stays inside its row`).toBe(true);
    expect(s.row, `the row of «${s.text}» keeps the height of the plot's row`).toBe(44);
  }
  expect(seen.some((s) => s.text.includes('البطاقة التجريبية')), 'the seeded card with a long name is among them').toBe(true);
});
