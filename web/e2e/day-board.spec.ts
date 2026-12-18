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

// Final re-review of 68708173 (minor): a short appointment just before an hour (10:55–10:59) is drawn 44px tall,
// over the top of the next hour; that hour's «+» still has a whole 44px target, and the appointment's own link
// is not hidden. Measured with hit tests, on a calendar answered by the test (nothing written to the account).
test('/day: a short item before an hour leaves that hour a full «+» target and keeps its own link', async ({ paired: page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one wide project is enough for a measure of targets');
  const day = riyadhToday();
  const short = { category: null, day, start: '10:55', end: '10:59', goal_ref: null, id: 'e2e-short', kind: 'appointment', minutes: null, part: null, source_ref: 'e2e-short', status: 'open', title: 'مكالمة قصيرة' };
  await page.route('**/v1/calendar?**', (route) => route.fulfill({ json: { from: day, to: day, days: 1, items: [short] } }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/day');
  const line = page.getByRole('region', { name: 'خط اليوم' });
  const plus = line.getByRole('link', { name: 'موعد جديد عند 11:00' });
  const item = line.getByRole('link', { name: /مكالمة قصيرة/ });
  await expect(plus).toBeAttached({ timeout: SYNC_TIMEOUT });
  await expect(item).toBeVisible();
  await plus.scrollIntoViewIfNeeded();
  const hits = await page.evaluate(() => {
    const plusEl = document.querySelector<HTMLElement>('a[aria-label="موعد جديد عند 11:00"]')!;
    const itemEl = [...document.querySelectorAll<HTMLElement>('a.tl-ev')].find((a) => a.textContent?.includes('مكالمة قصيرة'))!;
    const hit = (x: number, y: number, el: HTMLElement): boolean => el.contains(document.elementFromPoint(x, y));
    // the largest square of «+» that no item covers: every point of some 44×44 square inside the slot hits the slot
    const r = plusEl.getBoundingClientRect();
    let square = false;
    for (let top = r.top; top + 44 <= r.bottom + 0.5 && !square; top += 2) {
      for (let left = r.left; left + 44 <= r.right + 0.5 && !square; left += 2) {
        let all = true;
        for (let dy = 1; dy < 44 && all; dy += 6) for (let dx = 1; dx < 44 && all; dx += 6) all = hit(left + dx, top + dy, plusEl);
        square = all;
      }
    }
    const i = itemEl.getBoundingClientRect();
    return { square, itemHit: hit(i.left + i.width / 2, i.top + i.height / 2, itemEl) };
  });
  expect(hits.square, 'a whole 44px target of the 11:00 «+»').toBe(true);
  expect(hits.itemHit, 'the appointment link is not hidden').toBe(true);
});

// Re-review of 086a34a3 and ae9b8270: items that overlap share the width of the line in lanes. A run holds no more
// lanes than the width gives a whole 44px target each, and the items past them fold into one «+N» that opens the
// day in the calendar. Every link is hit-tested: a whole 44×44 square of it answers to a press (no lane hides
// another). On a calendar answered by the test, at the narrowest side column (1100) and on a phone (390).
for (const width of [1100, 390]) {
  test(`/day at ${width}: overlapping items keep a whole 44px target each, the rest fold into «+N»`, async ({ paired: page }) => {
    const day = riyadhToday();
    const kinds = ['focus', 'breath', 'meditation', 'focus', 'breath', 'meditation', 'focus', 'breath', 'meditation'] as const;
    const items = kinds.map((kind, i) => ({ category: null, day, start: '09:00', end: '09:20', goal_ref: null, id: `e2e-lane-${i}`, kind, minutes: 20, part: null, source_ref: `e2e-lane-${i}`, status: 'done', title: `جلسة ${i + 1}` }));
    await page.route('**/v1/calendar?**', (route) => route.fulfill({ json: { from: day, to: day, days: 1, items } }));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/day');
    const line = page.getByRole('region', { name: 'خط اليوم' });
    const toggle = line.getByRole('button', { name: 'عرض الساعات' });
    await expect(line.locator('a.tl-ev').first()).toBeAttached({ timeout: SYNC_TIMEOUT });
    if (await toggle.isVisible()) await toggle.click();
    const more = line.locator('a.tl-more');
    await expect(more).toHaveCount(1);
    await expect(more).toHaveAttribute('href', `/calendar?day=${day}`);
    await more.scrollIntoViewIfNeeded();
    const result = await page.evaluate(() => {
      const links = [...document.querySelectorAll<HTMLElement>('a.tl-ev')];
      // a point of the link's own box (its slot holds the link alone; the rounded corners show the slot): no other
      // item is drawn there
      const hit = (x: number, y: number, el: HTMLElement): boolean => (el.parentElement ?? el).contains(document.elementFromPoint(x, y));
      const whole = (el: HTMLElement): boolean => {
        // in the middle of the hours' scroll box, so its edge cuts nothing off
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        for (let top = r.top; top + 44 <= r.bottom + 0.5; top += 2) {
          for (let left = r.left; left + 44 <= r.right + 0.5; left += 2) {
            let all = true;
            for (let dy = 1; dy < 44 && all; dy += 6) for (let dx = 1; dx < 44 && all; dx += 6) all = hit(left + dx, top + dy, el);
            if (all) return true;
          }
        }
        return false;
      };
      const more = document.querySelector<HTMLElement>('a.tl-more')!;
      const folded = Number((more.textContent ?? '').replace('+', ''));
      // the items' area of the hour they are in, and that hour's row
      const evs = more.closest<HTMLElement>('.tl-hour-evs')!.getBoundingClientRect();
      const hour = more.closest<HTMLElement>('.tl-hour')!.getBoundingClientRect();
      return {
        shown: links.length - 1,
        folded,
        bad: links.filter((el) => !whole(el)).map((el) => el.textContent?.trim() ?? ''),
        room: { left: evs.left - hour.left, right: hour.right - evs.right },
      };
    });
    expect(result.bad, 'links without a whole 44×44 target').toEqual([]);
    expect(result.shown + result.folded, 'every item is drawn or counted in «+N»').toBe(kinds.length);
    // round 7: the items' area leaves the hour label's gutter on one side and the «+» column on the other, each
    // 44px or more (the two measures of ae9b8270, put back)
    expect(result.room.left, 'room beside the items (left)').toBeGreaterThanOrEqual(44);
    expect(result.room.right, 'room beside the items (right)').toBeGreaterThanOrEqual(44);
    await expectTargets44(page);
  });
}
