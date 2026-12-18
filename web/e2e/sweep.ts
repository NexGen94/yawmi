import type { Page } from '@playwright/test';

import { expectNoSeriousA11y, expectRingAtEveryTabStop, settleAnimations } from './a11y';
import { expect } from './fixtures';
import { seededDay } from './seeded-day';
import { expectActiveChoiceVisible, expectNoDefaultLinks, expectNoHorizontalScroll, expectTargets44, shot } from './shots';

// The routes of the end-to-end sweep and the checks it runs on each, shared by pages.spec.ts (every route in
// its three states: loading, server failing, offline) and matrix-routes.spec.ts (every route at 390 and 1440, light
// and dark). V3-11: moved here from pages.spec.ts unchanged, because one spec cannot import another.
// tests/route-coverage.test.ts reads `CASES` from this file.

export interface PageCase {
  /** The name of the screenshots. */
  slug: string;
  /** The path to visit; a function when the project's own habit is in it. */
  path: string | ((habit: string) => string);
  /** The page heading (`h1`). */
  heading: string | RegExp;
}

export const CASES: readonly PageCase[] = [
  { slug: 'home', path: '/', heading: 'الرئيسية' },
  { slug: 'day-morning', path: '/day/morning', heading: 'يومية الصباح' },
  { slug: 'day-evening', path: '/day/evening', heading: 'يومية المساء' },
  { slug: 'day', path: '/day', heading: 'اليوم' },
  { slug: 'day-log', path: '/day/log', heading: 'الحماس والامتنان' },
  { slug: 'habits', path: '/habits', heading: 'العادات' },
  { slug: 'habit-new', path: '/habits/new', heading: /عادة جديدة/ },
  // V3-08: the first-habit wizard
  { slug: 'habit-first', path: '/habits/first', heading: 'العادة الأولى' },
  { slug: 'achievements', path: '/habits/achievements', heading: 'إنجازاتي' },
  { slug: 'habit-detail', path: (habit) => `/habits/${habit}`, heading: /./ },
  { slug: 'habit-edit', path: (habit) => `/habits/${habit}/edit`, heading: /./ },
  { slug: 'calendar-week', path: `/calendar?view=week&day=${seededDay()}`, heading: 'التقويم' },
  { slug: 'calendar-month', path: `/calendar?view=month&day=${seededDay()}`, heading: 'التقويم' },
  { slug: 'calendar-agenda', path: `/calendar?view=agenda&day=${seededDay()}`, heading: 'التقويم' },
  { slug: 'week', path: `/week?start=${seededDay()}`, heading: 'هذا الأسبوع' },
  { slug: 'tasks', path: '/tasks', heading: 'المهام' },
  { slug: 'tasks-done', path: '/tasks?scope=done', heading: 'المهام' },
  { slug: 'goals-tree', path: '/goals?view=tree', heading: 'الأهداف' },
  { slug: 'goals-table', path: '/goals?view=table', heading: 'الأهداف' },
  { slug: 'goals-due', path: '/goals?view=due', heading: 'الأهداف' },
  { slug: 'goals-timeline', path: '/goals?view=timeline', heading: 'الأهداف' },
  { slug: 'goals-horizons', path: '/goals?view=horizons', heading: 'الأهداف' },
  { slug: 'goal-detail', path: '/goals/G-00000001', heading: /الهدف التجريبي الأول/ },
  { slug: 'review-week', path: '/review?tab=week', heading: 'المراجعة' },
  { slug: 'review-journal', path: '/review?tab=journal', heading: 'المراجعة' },
  { slug: 'review-mood', path: '/review?tab=mood', heading: 'المراجعة' },
  { slug: 'focus', path: '/focus', heading: 'التركيز' },
  { slug: 'breath', path: '/breath', heading: 'التنفّس' },
  { slug: 'meditate', path: '/meditate', heading: 'التأمل' },
  { slug: 'ask', path: '/ask', heading: 'مساعد يومي' },
  { slug: 'mission', path: '/mission', heading: 'رسالتي ورؤيتي' },
  { slug: 'settings', path: '/settings', heading: 'الإعدادات' },
  // W15: the public documents and the page a deleted account lands on
  { slug: 'privacy', path: '/privacy', heading: 'سياسة الخصوصية' },
  { slug: 'terms', path: '/terms', heading: 'شروط الاستخدام' },
  { slug: 'account-deleted', path: '/account-deleted?s=done', heading: 'تم حذف الحساب' },
  // W18: the fallback route (`<Route default>`) for a path the app does not know
  { slug: 'not-found', path: '/no-such-page', heading: 'الصفحة غير موجودة' },
];

/** The page has drawn what it will draw: its heading is there and no placeholder is left. */
export async function settle(page: Page, heading: string | RegExp): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name: heading }).first()).toBeVisible();
  await expect(page.locator('main .skeleton')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

/** The three checks and the screenshot of the page as it is now. */
export async function inspect(page: Page, slug: string): Promise<void> {
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await expectNoDefaultLinks(page);
  await expectActiveChoiceVisible(page);
  await expectTargets44(page);
  await shot(page, slug);
}

/** W18: the loaded page at the two widths the projects do not have (768, a tablet, and 1440, a wide
 *  desktop): no sideways scroll and every control at least 44 px, then the window goes back to the
 *  project's own size. */
export async function inspectWidths(page: Page): Promise<void> {
  const original = page.viewportSize();
  try {
    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settleLayout(page);
      await expectNoHorizontalScroll(page);
      await expectTargets44(page);
    }
  } finally {
    if (original) {
      await page.setViewportSize(original);
      await settleLayout(page);
    }
  }
}

/** After a change of width: two frames, so the layout of the new width is drawn, then the shell's own
 *  layout for that width, then the animations it started. PR 146 e2e: a width across 640 px (mobile's
 *  390 and 768) makes the shell swap its sidebar for the top and bottom bars, and that swap may land a
 *  frame after the resize; what follows (the measures at 768, the keyboard walk at 390) must see the page
 *  as it is at that width, not controls about to be taken out. */
export async function settleLayout(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await page.waitForFunction(() => {
    const shell = document.querySelector('.shell');
    return shell === null || shell.getAttribute('data-layout') === (matchMedia('(min-width: 640px)').matches ? 'wide' : 'narrow');
  });
  await settleAnimations(page);
}

/** W18: the keyboard user's path through the page as it is now, from its start: every stop shows a
 *  focus ring, and there is at least one stop. */
export async function inspectKeyboard(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await expectRingAtEveryTabStop(page, 60), 'the page has a tab order').toBeGreaterThan(0);
}
