import { randomUUID } from 'node:crypto';

import { expectNoSeriousA11y } from './a11y';
import { type Api, expect, riyadhToday, SYNC_TIMEOUT, test } from './fixtures';
import { expectNoHorizontalScroll, expectTargets44, shot } from './shots';
import type { Page } from '@playwright/test';

// «اليوم» (V3-05, D-171 #11): /day is the board and stays on /day, and the four pages of the day fill the
// page: at 1440 and 1920 nothing is left empty on the side of `main` (acceptance 2 of V3-05). The gap is
// measured, not looked at: the outer edge of the widest block of `main` meets the inner edge of `main`.

const ROUTES: readonly { path: string; heading: string }[] = [
  { path: '/day', heading: 'اليوم' },
  { path: '/day/morning', heading: 'يومية الصباح' },
  { path: '/day/evening', heading: 'يومية المساء' },
  { path: '/day/log', heading: 'الحماس والامتنان' },
];

/** The empty band between `main`'s inner edges and the cards inside it, on the left and on the right. The cards
 *  are measured, not the route's wrapper (GPT review r1: a full-width wrapper around narrow cards passed). */
async function sideGaps(page: Page): Promise<{ left: number; right: number; cards: number }> {
  return page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    const box = main.getBoundingClientRect();
    const style = getComputedStyle(main);
    const inner = { left: box.left + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.paddingRight) };
    const cards = [...main.querySelectorAll<HTMLElement>('.card')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && el.closest('dialog, [role="dialog"]') === null && getComputedStyle(el).position !== 'fixed';
    });
    const left = Math.min(...cards.map((el) => el.getBoundingClientRect().left));
    const right = Math.max(...cards.map((el) => el.getBoundingClientRect().right));
    return { left: Math.round(left - inner.left), right: Math.round(inner.right - right), cards: cards.length };
  });
}

/** A morning twenty days ago with an enthusiasm and a gratitude line, so the log has its card of thirty days
 *  whatever ran before (an empty log is one empty-state line, with no card to measure). Twenty days back: no
 *  other spec writes that day. */
async function seedLogDay(api: Api): Promise<void> {
  const date = new Date(`${riyadhToday()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 20);
  const day = date.toISOString().slice(0, 10);
  const answers = { priorities: [], enthusiasm: 'عالٍ', gratitude: ['قياس العرض'], note: '' };
  await api.send('POST', '/v1/events', {
    events: [{ id: randomUUID(), type: 'journal_saved', occurred_at: `${day}T08:00:00+03:00`, payload: { part: 'morning', day, answers } }],
  });
}

test('/day draws the board and stays on /day', async ({ paired: page }) => {
  await page.goto('/day');
  await expect(page.getByRole('heading', { level: 1, name: 'اليوم' })).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(page.getByRole('region', { name: /^مهام اليوم/ }).first()).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(page.getByRole('region', { name: 'خط اليوم' })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/day$/);
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectTargets44(page);
});

for (const width of [1440, 1920]) {
  for (const { path, heading } of ROUTES) {
    test(`${path} at ${width}: no empty band on either side of main`, async ({ paired: page, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'one wide project is enough for a measure of widths');
      if (path === '/day/log') await seedLogDay(api);
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: SYNC_TIMEOUT });
      await expect(page.locator('main .skeleton, main [aria-busy="true"]')).toHaveCount(0, { timeout: SYNC_TIMEOUT });
      const gaps = await sideGaps(page);
      expect(gaps.cards, `cards measured on ${path}`).toBeGreaterThan(0);
      expect(gaps.left, `left band of ${path} at ${width}`).toBeLessThanOrEqual(1);
      expect(gaps.right, `right band of ${path} at ${width}`).toBeLessThanOrEqual(1);
      await shot(page, `v3-05${path.replaceAll('/', '-')}-${width}`);
    });
  }
}

// GPT review r1 #4: on a phone every part of the board is the full width of the column (they shrank to their
// content: 202, 224 and 295 of 343px), and they come in the reading order.
test('/day at 390: every part of the board is the full width, in reading order', async ({ paired: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/day');
  await expect(page.getByRole('heading', { level: 1, name: 'اليوم' })).toBeVisible({ timeout: SYNC_TIMEOUT });
  await expect(page.locator('main .skeleton, main [aria-busy="true"]')).toHaveCount(0, { timeout: SYNC_TIMEOUT });
  const parts = await page.evaluate(() => {
    const grid = document.querySelector('.board-grid') as HTMLElement;
    const width = grid.getBoundingClientRect().width;
    const cards = [...grid.querySelectorAll<HTMLElement>(':scope > .card, :scope > .board-main > .card')];
    return { width, cards: cards.map((c) => ({ w: c.getBoundingClientRect().width, top: c.getBoundingClientRect().top })) };
  });
  expect(parts.cards.length).toBeGreaterThanOrEqual(3);
  for (const card of parts.cards) expect(Math.abs(card.w - parts.width)).toBeLessThanOrEqual(1);
  const tops = parts.cards.map((c) => c.top);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await expectNoHorizontalScroll(page);
});
